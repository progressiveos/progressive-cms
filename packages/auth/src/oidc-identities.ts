import { createHash, randomBytes } from "node:crypto";
import type { DbClient, DbPool } from "@pcms/core";
import { normalizeEmail } from "./email.js";
import { AuthError } from "./errors.js";
import {
  type OidcAttemptSecrets,
  oidcRejected,
  type VerifiedOidcLogin,
  type VerifiedOidcLogout,
} from "./oidc-provider.js";
import { lockRoleChanges } from "./owner-invariant.js";
import { recordSecurityEvent } from "./security-events.js";
import { createUserWithinTransaction, type UserRecord } from "./users.js";

const ATTEMPT_SECONDS = 300;

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

type IdentityRow = {
  issuer: string;
  subject: string;
  user_id: string | null;
  linked_at: Date;
  unlinked_at: Date | null;
  provisioning_status: "LINKED" | "PROVISIONED";
};

type UserRow = {
  id: UserRecord["id"];
  display_name: string;
  status: UserRecord["status"];
  created_at: Date;
  disabled_at: Date | null;
};

type AssignmentState = "ASSIGNED" | "SUSPENDED" | "REVOKED";
export const oidcAssignmentModes = ["JIT", "APPLICATION_API", "EXISTING_ACCOUNT_LINK"] as const;
type AssignmentMode = (typeof oidcAssignmentModes)[number];

export interface OidcAssignmentChange extends IdentityLocator {
  applicationId: string;
  assignmentId: string;
  principalId: string;
  assignmentVersion: number;
  status: AssignmentState;
  mode: AssignmentMode;
  requestId?: string;
}

type ReceiptStatus = "LINKED" | "PROVISIONED" | "PENDING" | "NOT_REQUIRED";
type AssignmentRow = {
  status: AssignmentState;
  assignment_version: string;
  revoked_sessions: number;
  application_id: string | null;
  assignment_id: string | null;
  principal_id: string | null;
  provisioning_mode: AssignmentMode | null;
  receipt_status: ReceiptStatus | null;
  receipt_account_ref: string | null;
};

interface IdentityLocator {
  issuer: string;
  clientId: string;
  subject: string;
}

async function oidcTransaction<T>(pool: DbPool, work: (db: DbClient) => Promise<T>): Promise<T> {
  return pool.withTransaction(async (db) => {
    // Serializes identity changes with federation session creation and revoke delivery.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('pcms:auth:oidc'))");
    return work(db);
  });
}

export async function listUserOidcIdentities(pool: DbPool, userId: string) {
  const result = await pool.query<IdentityRow>(
    "SELECT * FROM auth_oidc_identities WHERE user_id=$1 ORDER BY issuer, linked_at DESC",
    [userId],
  );
  return result.rows.map((row) => ({
    issuer: row.issuer,
    subject: row.subject,
    linkedAt: row.linked_at,
    unlinkedAt: row.unlinked_at,
  }));
}

export async function createOperatorOidcLink(
  pool: DbPool,
  input: { userId: string; publicOrigin: string; actorId: string; reason: string },
) {
  const code = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ATTEMPT_SECONDS * 1000);
  await pool.withTransaction(async (db) => {
    await lockRoleChanges(db);
    await db.query("DELETE FROM auth_oidc_link_requests WHERE expires_at <= now()");
    const result = await db.query(
      `INSERT INTO auth_oidc_link_requests (request_hash,user_id,actor_id,expires_at)
       SELECT $2,id,$3,$4 FROM users WHERE id=$1 AND status='ACTIVE'`,
      [input.userId, hash(code), input.actorId, expiresAt],
    );
    if (result.rowCount !== 1) throw new AuthError("AUTH_VALIDATION", "active user not found", 404);
    await recordSecurityEvent(db, null, {
      type: "OIDC_LINK_REQUESTED",
      actorType: "OPERATOR",
      actorId: input.actorId,
      subjectType: "user",
      subjectId: input.userId,
      transport: "cli",
      metadata: { source: "local_cli", reason: input.reason },
    });
  });
  const url = new URL("/admin/?direct=1", input.publicOrigin);
  url.hash = `/oidc-link/${code}`;
  return { url: url.href, expiresAt };
}

export async function unlinkUserOidcIdentity(
  pool: DbPool,
  input: { userId: string; issuer?: string; actorId: string; reason: string },
) {
  return oidcTransaction(pool, async (db) => {
    const params = [input.userId, input.issuer ?? null];
    const links = await db.query(
      `UPDATE auth_oidc_identities SET unlinked_at=now()
       WHERE user_id=$1 AND unlinked_at IS NULL AND ($2::text IS NULL OR issuer=$2)`,
      params,
    );
    const sessions = await db.query(
      `UPDATE auth_sessions SET revoked_at=now(),revoked_reason='oidc unlink'
       WHERE user_id=$1 AND revoked_at IS NULL AND oidc_issuer IS NOT NULL
       AND ($2::text IS NULL OR oidc_issuer=$2)`,
      params,
    );
    await db.query("DELETE FROM auth_oidc_attempts WHERE user_id=$1", [input.userId]);
    await db.query("DELETE FROM auth_oidc_link_requests WHERE user_id=$1", [input.userId]);
    await recordSecurityEvent(db, null, {
      type: "OIDC_UNLINKED",
      actorType: "OPERATOR",
      actorId: input.actorId,
      subjectType: "user",
      subjectId: input.userId,
      transport: "cli",
      metadata: { source: "local_cli", reason: input.reason, count: links.rowCount },
    });
    return { unlinked: links.rowCount, sessionsRevoked: sessions.rowCount };
  });
}

export async function saveOidcAttempt(
  pool: DbPool,
  input: OidcAttemptSecrets & {
    browser: string;
    userId?: string;
    sessionId?: string;
    operatorCode?: string;
  },
) {
  await oidcTransaction(pool, async (db) => {
    await lockRoleChanges(db);
    await db.query("DELETE FROM auth_oidc_attempts WHERE expires_at <= now()");
    let operatorId: string | null = null;
    if (input.operatorCode !== undefined) {
      const claimed = await db.query<{ actor_id: string }>(
        `DELETE FROM auth_oidc_link_requests
         WHERE request_hash=$1 AND user_id=$2 AND expires_at>now() RETURNING actor_id`,
        [hash(input.operatorCode), input.userId],
      );
      const request = claimed.rows[0];
      if (!request) throw oidcRejected();
      operatorId = request.actor_id;
    }
    await db.query(
      `INSERT INTO auth_oidc_attempts (state_hash,browser_hash,nonce,verifier,user_id,local_session_id,operator_id,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now()+make_interval(secs=>$8))`,
      [
        hash(input.state),
        hash(input.browser),
        input.nonce,
        input.verifier,
        input.userId ?? null,
        input.sessionId ?? null,
        operatorId,
        ATTEMPT_SECONDS,
      ],
    );
  });
}

export async function claimOidcAttempt(pool: DbPool, state: string, browser: string) {
  const result = await pool.query<{
    nonce: string;
    verifier: string;
    user_id: string | null;
    local_session_id: string | null;
  }>(
    `UPDATE auth_oidc_attempts SET claimed_at=now()
     WHERE state_hash=$1 AND browser_hash=$2 AND expires_at>now() AND claimed_at IS NULL
     RETURNING nonce,verifier,user_id,local_session_id`,
    [hash(state), hash(browser)],
  );
  const row = result.rows[0];
  if (!row) throw oidcRejected();
  return {
    state,
    nonce: row.nonce,
    verifier: row.verifier,
    userId: row.user_id,
    sessionId: row.local_session_id,
  };
}

async function assignment(db: DbPool | DbClient, identity: IdentityLocator) {
  const result = await db.query<AssignmentRow>(
    `SELECT assignment_version,status,revoked_sessions,application_id,assignment_id,principal_id,
            provisioning_mode,receipt_status,receipt_account_ref FROM auth_oidc_assignments
     WHERE issuer=$1 AND client_id=$2 AND subject=$3`,
    [identity.issuer, identity.clientId, identity.subject],
  );
  return result.rows[0];
}

async function identityRow(db: DbPool | DbClient, identity: IdentityLocator) {
  const result = await db.query<IdentityRow>(
    "SELECT * FROM auth_oidc_identities WHERE issuer=$1 AND subject=$2",
    [identity.issuer, identity.subject],
  );
  return result.rows[0];
}

async function bindIdentity(
  db: DbClient,
  identity: IdentityLocator,
  userId: string,
  kind: IdentityRow["provisioning_status"],
) {
  await db.query(
    `INSERT INTO auth_oidc_identities (issuer,subject,user_id,provisioning_status)
     VALUES ($1,$2,$3,$4) ON CONFLICT (issuer,subject)
     DO UPDATE SET unlinked_at=NULL,linked_at=now()
     WHERE auth_oidc_identities.user_id=excluded.user_id AND auth_oidc_identities.unlinked_at IS NOT NULL`,
    [identity.issuer, identity.subject, userId, kind],
  );
}

async function activeUser(db: DbClient, id: string): Promise<UserRecord | null> {
  const result = await db.query<UserRow>(
    "SELECT * FROM users WHERE id=$1 AND status='ACTIVE' FOR SHARE",
    [id],
  );
  const row = result.rows[0];
  return row
    ? {
        id: row.id,
        displayName: row.display_name,
        status: row.status,
        createdAt: row.created_at,
        disabledAt: row.disabled_at,
      }
    : null;
}

export async function completeOidcLogin<T>(
  pool: DbPool,
  identity: VerifiedOidcLogin,
  options: {
    allowJit: boolean;
    assignmentApplicationId?: string;
    attemptState: string;
    isMfaRequired: (user: UserRecord, db: DbClient) => Promise<boolean>;
  },
  issueSession: (db: DbClient, user: UserRecord) => Promise<T>,
): Promise<T> {
  const completed = await oidcTransaction(pool, async (db) => {
    await lockRoleChanges(db);
    const consumed = await db.query<{
      user_id: string | null;
      local_session_id: string | null;
      operator_id: string | null;
    }>(
      `DELETE FROM auth_oidc_attempts
       WHERE state_hash=$1 AND claimed_at IS NOT NULL AND expires_at>now()
       RETURNING user_id,local_session_id,operator_id`,
      [hash(options.attemptState)],
    );
    const attempt = consumed.rows[0];
    if (!attempt) throw oidcRejected();
    const currentAssignment = await assignment(db, identity);
    if (
      (currentAssignment && currentAssignment.status !== "ASSIGNED") ||
      (options.assignmentApplicationId !== undefined &&
        currentAssignment?.application_id !== options.assignmentApplicationId)
    ) {
      throw oidcRejected();
    }
    const alreadyLoggedOut = await db.query(
      `SELECT 1 FROM auth_oidc_logout_events WHERE issuer=$1 AND client_id=$2
       AND (subject IS NULL OR subject=$3) AND (sid IS NULL OR sid=$4)
       AND issued_at >= to_timestamp($5) LIMIT 1`,
      [identity.issuer, identity.clientId, identity.subject, identity.sid, identity.issuedAt],
    );
    if (alreadyLoggedOut.rowCount) throw oidcRejected();
    const existing = await identityRow(db, identity);
    if (attempt.user_id) {
      const user = await activeUser(db, attempt.user_id);
      if (!user) throw oidcRejected();
      const proof = await db.query<{ mfa_at: Date | null }>(
        `SELECT mfa_at FROM auth_sessions
         WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND oidc_issuer IS NULL
         AND mfa_pending_until IS NULL AND expires_at>clock_timestamp()
         AND authenticated_at >= clock_timestamp() - interval '5 minutes'
         FOR UPDATE`,
        [attempt.local_session_id, user.id],
      );
      const live = proof.rows[0];
      if (!live || (live.mfa_at === null && (await options.isMfaRequired(user, db)))) {
        throw oidcRejected();
      }
      const occupied = await db.query(
        `SELECT 1 FROM auth_oidc_identities
         WHERE user_id=$1 AND issuer=$2 AND subject<>$3 AND unlinked_at IS NULL`,
        [user.id, identity.issuer, identity.subject],
      );
      if ((existing && existing.user_id !== user.id) || occupied.rowCount) {
        await recordSecurityEvent(db, null, {
          type: "OIDC_LINK_CONFLICT",
          actorType: "USER",
          actorId: user.id,
          subjectType: "user",
          subjectId: user.id,
          transport: "web",
        });
        return null;
      }
      if (!existing || existing.unlinked_at !== null) {
        await bindIdentity(db, identity, user.id, "LINKED");
        await recordSecurityEvent(db, null, {
          type: "OIDC_LINKED",
          actorType: "USER",
          actorId: user.id,
          subjectType: "user",
          subjectId: user.id,
          transport: "web",
          metadata:
            attempt.operator_id === null ? {} : { initiating_operator: attempt.operator_id },
        });
      }
      return { session: await issueSession(db, user) };
    }
    if (existing) {
      const user =
        existing.user_id && existing.unlinked_at === null
          ? await activeUser(db, existing.user_id)
          : null;
      if (!user) throw oidcRejected();
      return { session: await issueSession(db, user) };
    }
    if (
      !options.allowJit ||
      currentAssignment?.provisioning_mode === "EXISTING_ACCOUNT_LINK" ||
      !identity.verifiedEmail
    ) {
      throw oidcRejected();
    }
    let email: string;
    try {
      email = normalizeEmail(identity.verifiedEmail);
    } catch {
      throw oidcRejected();
    }
    const matchingEmail = await db.query("SELECT 1 FROM user_emails WHERE email_normalized=$1", [
      email,
    ]);
    if (matchingEmail.rowCount) throw oidcRejected();
    let user: UserRecord;
    try {
      user = await createUserWithinTransaction(db, {
        email,
        displayName: email.slice(0, 200),
        emailVerified: true,
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      ) {
        throw oidcRejected();
      }
      throw error;
    }
    await bindIdentity(db, identity, user.id, "PROVISIONED");
    await recordSecurityEvent(db, null, {
      type: "OIDC_PROVISIONED",
      actorType: "USER",
      actorId: user.id,
      subjectType: "user",
      subjectId: user.id,
      transport: "web",
    });
    return { session: await issueSession(db, user) };
  });
  if (completed === null) throw oidcRejected();
  return completed.session;
}

export async function applyOidcLogout(pool: DbPool, event: VerifiedOidcLogout) {
  return oidcTransaction(pool, async (db) => {
    await db.query(
      "DELETE FROM auth_oidc_logout_events WHERE issued_at < now() - interval '10 minutes'",
    );
    const delivery = await db.query(
      `INSERT INTO auth_oidc_logout_events (issuer,client_id,event_id,subject,sid,issued_at)
       VALUES ($1,$2,$3,$4,$5,to_timestamp($6)) ON CONFLICT DO NOTHING`,
      [event.issuer, event.clientId, event.jti, event.subject, event.sid, event.issuedAt],
    );
    if (!delivery.rowCount) return 0;
    const revoked = await db.query(
      `UPDATE auth_sessions SET revoked_at=now(),revoked_reason='oidc backchannel logout'
       WHERE oidc_issuer=$1 AND oidc_client_id=$2 AND revoked_at IS NULL
       AND ($3::text IS NULL OR oidc_subject=$3) AND ($4::text IS NULL OR oidc_sid=$4)
       AND authenticated_at <= to_timestamp($5 + 1)`,
      [event.issuer, event.clientId, event.subject, event.sid, event.issuedAt],
    );
    await recordSecurityEvent(db, null, {
      type: "OIDC_LOGOUT",
      actorType: "SYSTEM",
      actorId: "oidc:provider",
      transport: "api",
      metadata: { revoked: revoked.rowCount },
    });
    return revoked.rowCount;
  });
}

export async function getOidcAssignmentStatus(db: DbPool | DbClient, identity: IdentityLocator) {
  const projected = await assignment(db, identity);
  const mapping = await identityRow(db, identity);
  const linked = mapping?.user_id != null && mapping.unlinked_at === null;
  return {
    assignmentVersion: projected ? Number(projected.assignment_version) : null,
    status: projected?.status ?? null,
    provisioningStatus: linked ? mapping.provisioning_status : "PENDING",
    ...(linked ? { targetAccountRef: mapping.user_id } : {}),
    revocation: {
      action: "FEDERATED_SESSIONS",
      revoked: projected?.revoked_sessions ?? 0,
      localSessionsRetained: true,
    },
  };
}

export async function applyOidcAssignment(pool: DbPool, input: OidcAssignmentChange) {
  return oidcTransaction(pool, async (db) => {
    const receipt = (status: ReceiptStatus, ref: string | null) => ({
      assignmentId: input.assignmentId,
      assignmentVersion: input.assignmentVersion,
      status,
      ...(ref === null ? {} : { targetAccountRef: ref }),
    });
    const conflict = () =>
      new AuthError("AUTH_OIDC_CONFLICT", "stale or conflicting assignment update", 409);
    const previous = await assignment(db, input);
    const previousVersion = Number(previous?.assignment_version ?? 0);
    if (previous) {
      if (
        previous.application_id !== input.applicationId ||
        previous.assignment_id !== input.assignmentId ||
        previous.principal_id !== input.principalId ||
        previousVersion > input.assignmentVersion
      ) {
        throw conflict();
      }
      if (previousVersion === input.assignmentVersion) {
        if (
          previous.status !== input.status ||
          previous.provisioning_mode !== input.mode ||
          !previous.receipt_status
        ) {
          throw conflict();
        }
        return receipt(previous.receipt_status, previous.receipt_account_ref);
      }
    } else {
      const occupied = await db.query(
        `SELECT 1 FROM auth_oidc_assignments WHERE assignment_id=$1 OR (application_id=$2 AND principal_id=$3)`,
        [input.assignmentId, input.applicationId, input.principalId],
      );
      if (occupied.rowCount) throw conflict();
    }
    const local = await identityRow(db, input);
    let revoked = 0;
    let status: ReceiptStatus = "PENDING";
    let ref: string | null = null;
    if (input.status !== "ASSIGNED") {
      const result = await db.query(
        `UPDATE auth_sessions SET revoked_at=now(),revoked_reason='oidc assignment disabled'
         WHERE oidc_issuer=$1 AND oidc_client_id=$2 AND oidc_subject=$3 AND revoked_at IS NULL`,
        [input.issuer, input.clientId, input.subject],
      );
      revoked = result.rowCount ?? 0;
      status = "NOT_REQUIRED";
    } else if (local?.user_id && local.unlinked_at === null && (await activeUser(db, local.user_id))) {
      status = local.provisioning_status;
      ref = local.user_id;
    }
    await db.query(
      `INSERT INTO auth_oidc_assignments (issuer,client_id,subject,assignment_version,status,revoked_sessions,
        application_id,assignment_id,principal_id,provisioning_mode,receipt_status,receipt_account_ref)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (issuer,client_id,subject) DO UPDATE SET assignment_version=excluded.assignment_version,
        status=excluded.status,revoked_sessions=excluded.revoked_sessions,provisioning_mode=excluded.provisioning_mode,
        receipt_status=excluded.receipt_status,receipt_account_ref=excluded.receipt_account_ref,updated_at=now()`,
      [
        input.issuer, input.clientId, input.subject, input.assignmentVersion, input.status, revoked,
        input.applicationId, input.assignmentId, input.principalId, input.mode, status, ref,
      ],
    );
    await recordSecurityEvent(db, null, {
      type: "OIDC_ASSIGNMENT_CHANGED",
      actorType: "SYSTEM",
      actorId: "oidc:assignment-connector",
      subjectType: "user",
      subjectId: local?.user_id ?? null,
      transport: "api",
      metadata: {
        assignmentId: input.assignmentId,
        applicationId: input.applicationId,
        requestId: input.requestId,
        status: input.status,
        version: input.assignmentVersion,
        revoked,
      },
    });
    return receipt(status, ref);
  });
}
