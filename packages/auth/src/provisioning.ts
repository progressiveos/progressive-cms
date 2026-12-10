// User provisioning & recovery flows (PCMS-AUTH-T003/T006; Auth spec §9–§19).
//
// There is NO public registration: every account enters through an operator
// (bootstrap), an authorized administrator, or an invitation token issued by
// one of those flows. One-time tokens are stored as SHA-256 hashes, are
// single-use (transactional claim) and expire. Password reset responses are
// enumeration-safe: the issue step returns the same shape whether or not the
// address exists.
import { createHash, randomBytes } from "node:crypto";
import type { DbClient, DbPool } from "@pcms/core";
import { newStableId } from "@pcms/core";
import { AuthError } from "./errors.js";
import { assertNoActiveOwner, lockRoleChanges } from "./owner-invariant.js";
import type { PasswordCredentialService } from "./password.js";
import type { PasswordPolicy } from "./password-policy.js";
import type { RoleChangeContext, RoleService } from "./roles.js";
import { recordSecurityEvent, type SecurityEventSink } from "./security-events.js";
import { createUserWithinTransaction, type UserIdentityService, type UserRecord } from "./users.js";

export interface ProvisioningOptions {
  /** Invitation token lifetime (spec: one-time, time-limited). */
  inviteTtlMilliseconds?: number;
  /** Password-reset token lifetime. */
  resetTtlMilliseconds?: number;
}

export interface ProvisioningService {
  /**
   * Operator/CLI bootstrap of the first OWNER (spec §10). Fails once any
   * active OWNER exists. Email is operator-verified at creation.
   */
  bootstrapOwner(input: {
    displayName: string;
    email: string;
    password: string;
    actorId?: string;
    reason?: string;
  }): Promise<UserRecord>;
  /**
   * Admin user creation with an initial role + invitation token (spec §9).
   * The raw token is returned once for delivery through the mail channel;
   * only its hash is stored.
   */
  createUserWithRole(input: {
    displayName: string;
    email: string;
    roleKey: string;
    creator: RoleChangeContext;
  }): Promise<{ user: UserRecord; inviteToken: string; expiresAt: Date }>;
  /** Admin creates an account with an initial password; email stays unverified. */
  createUserWithPassword(input: {
    displayName: string;
    email: string;
    roleKey: string;
    password: string;
    creator: RoleChangeContext;
  }): Promise<UserRecord>;
  /** Invitation acceptance: sets the first password, verifies the email. */
  acceptInvite(input: { inviteToken: string; password: string }): Promise<UserRecord>;
  /**
   * Password reset request (spec §18). Enumeration-safe: returns null both
   * when the address is unknown and when mail cannot be delivered — callers
   * respond identically. The raw token exists only in the return value for
   * the mail adapter.
   */
  issuePasswordReset(input: { email: string }): Promise<{ resetToken: string | null }>;
  /** Reset acceptance: one-time token, sets password, revokes sessions. */
  resetPassword(input: { resetToken: string; password: string }): Promise<{ userId: string }>;
}

export function createProvisioningService(
  pool: DbPool,
  deps: {
    users: UserIdentityService;
    passwords: PasswordCredentialService;
    policy: PasswordPolicy;
    roles: RoleService;
    securitySink?: SecurityEventSink | null;
    /**
     * Invoked after a password changes (invite acceptance / reset) so the
     * session layer can revoke existing sessions (spec §18; wired by the
     * composition root once sessions exist).
     */
    onPasswordChanged?: (userId: string) => Promise<void>;
  },
  options: ProvisioningOptions = {},
): ProvisioningService {
  const inviteTtl = options.inviteTtlMilliseconds ?? 7 * 24 * 60 * 60 * 1000;
  const resetTtl = options.resetTtlMilliseconds ?? 60 * 60 * 1000;

  async function createOneTimeToken(
    userId: string,
    kind: "invite" | "password_reset",
    ttlMilliseconds: number,
    createdBy: string | null,
    db: DbClient = pool,
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256(token);
    const expiresAt = new Date(Date.now() + ttlMilliseconds);
    await db.query(
      `INSERT INTO auth_one_time_tokens (id, user_id, kind, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [newStableId(), userId, kind, tokenHash, expiresAt, createdBy],
    );
    return { token, expiresAt };
  }

  /** Transactional single-use claim; rejects unknown/expired/replayed tokens. */
  async function claimOneTimeToken(
    token: string,
    kind: "invite" | "password_reset",
  ): Promise<{ id: string; userId: string }> {
    const tokenHash = sha256(token);
    const claimResult = await pool.withTransaction(async (tx) => {
      const found = await tx.query<{ id: string; user_id: string; expires_at: Date }>(
        "SELECT id, user_id, expires_at FROM auth_one_time_tokens WHERE token_hash = $1 AND kind = $2",
        [tokenHash, kind],
      );
      const row = found.rows[0];
      if (row === undefined) {
        throw new AuthError("AUTH_TOKEN_INVALID", "token is not valid", 400);
      }
      if (row.expires_at.getTime() <= Date.now()) {
        throw new AuthError("AUTH_TOKEN_EXPIRED", "token has expired", 400);
      }
      const claimed = await tx.query(
        "UPDATE auth_one_time_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL",
        [row.id],
      );
      if (claimed.rowCount === 0) {
        throw new AuthError("AUTH_TOKEN_INVALID", "token was already used", 400);
      }
      return { id: row.id, userId: row.user_id };
    });
    return claimResult;
  }

  async function recordCreated(
    tx: DbClient,
    context: RoleChangeContext,
    userId: string,
    role: string,
    type: "USER_CREATED" | "OWNER_BOOTSTRAPPED" = "USER_CREATED",
  ): Promise<void> {
    await recordSecurityEvent(tx, deps.securitySink, {
      type,
      actorType: context.actorType,
      actorId: context.actorId,
      subjectType: "user",
      subjectId: userId,
      transport: context.transport,
      metadata: {
        role,
        reason: context.reason,
        ...(context.transport === "operator" ? { source: "local_cli" } : {}),
      },
    });
  }

  async function insertInitialPassword(tx: DbClient, userId: string, verifier: string) {
    await tx.query(
      "INSERT INTO auth_credentials (id, user_id, kind, verifier) VALUES ($1, $2, 'password', $3)",
      [newStableId(), userId, verifier],
    );
  }

  return {
    async bootstrapOwner(input) {
      await deps.policy.validate(input.password);
      const verifier = await deps.passwords.hashPassword(input.password);
      const context: RoleChangeContext = {
        actorType: "OPERATOR",
        actorId: input.actorId ?? "operator:bootstrap",
        transport: "operator",
        reason: input.reason ?? "first_local_owner",
      };
      return pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        await assertNoActiveOwner(tx);
        const user = await createUserWithinTransaction(tx, { ...input, emailVerified: true });
        await deps.roles.assignInitialRole(tx, user.id, "OWNER", context, deps.securitySink);
        await insertInitialPassword(tx, user.id, verifier);
        await recordCreated(tx, context, user.id, "OWNER", "OWNER_BOOTSTRAPPED");
        return user;
      });
    },

    async createUserWithRole(input) {
      return pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        const user = await createUserWithinTransaction(tx, input);
        await deps.roles.assignInitialRole(
          tx,
          user.id,
          input.roleKey,
          input.creator,
          deps.securitySink,
        );
        const { token, expiresAt } = await createOneTimeToken(
          user.id,
          "invite",
          inviteTtl,
          input.creator.actorId,
          tx,
        );
        await recordCreated(tx, input.creator, user.id, input.roleKey);
        return { user, inviteToken: token, expiresAt };
      });
    },

    async createUserWithPassword(input) {
      await deps.policy.validate(input.password);
      const verifier = await deps.passwords.hashPassword(input.password);
      return pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        const user = await createUserWithinTransaction(tx, input);
        await deps.roles.assignInitialRole(
          tx,
          user.id,
          input.roleKey,
          input.creator,
          deps.securitySink,
        );
        await insertInitialPassword(tx, user.id, verifier);
        await recordCreated(tx, input.creator, user.id, input.roleKey);
        return user;
      });
    },

    async acceptInvite(input): Promise<UserRecord> {
      await deps.policy.validate(input.password);
      const verifier = await deps.passwords.hashPassword(input.password);
      const claimed = await claimOneTimeToken(input.inviteToken, "invite");
      await deps.passwords.setPassword(claimed.userId, verifier);
      await deps.users.markPrimaryEmailVerified(claimed.userId);
      await recordSecurityEvent(pool, deps.securitySink, {
        type: "USER_ACTIVATED",
        actorType: "USER",
        actorId: claimed.userId,
        subjectType: "user",
        subjectId: claimed.userId,
        transport: "web",
      });
      const user = await deps.users.findUserById(claimed.userId);
      if (user === null) throw new AuthError("AUTH_VALIDATION", "invited user not found");
      return user;
    },

    async issuePasswordReset(input): Promise<{ resetToken: string | null }> {
      const found = await deps.users.findUserByEmail(input.email);
      if (found === null || found.user.status !== "ACTIVE") {
        // Enumeration safety: identical shape, no token, no event that could
        // be observed by the unauthenticated requester.
        return { resetToken: null };
      }
      const { token } = await createOneTimeToken(
        found.user.id,
        "password_reset",
        resetTtl,
        "self-service",
      );
      await recordSecurityEvent(pool, deps.securitySink, {
        type: "PASSWORD_RESET_REQUESTED",
        actorType: "USER",
        actorId: found.user.id,
        subjectType: "user",
        subjectId: found.user.id,
        metadata: { emailKnown: true },
      });
      return { resetToken: token };
    },

    async resetPassword(input): Promise<{ userId: string }> {
      await deps.policy.validate(input.password);
      const verifier = await deps.passwords.hashPassword(input.password);
      const claimed = await claimOneTimeToken(input.resetToken, "password_reset");
      await deps.passwords.setPassword(claimed.userId, verifier);
      await deps.onPasswordChanged?.(claimed.userId);
      await recordSecurityEvent(pool, deps.securitySink, {
        type: "PASSWORD_RESET",
        actorType: "USER",
        actorId: claimed.userId,
        subjectType: "user",
        subjectId: claimed.userId,
        transport: "web",
      });
      return { userId: claimed.userId };
    },
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
