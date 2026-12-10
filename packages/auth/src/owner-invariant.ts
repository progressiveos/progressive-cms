// Last-active-OWNER invariant (PCMS-AUTH-T017; Auth spec §11, §40).
//
// Keep the check and the mutation in the same transaction. Serializing
// grants, status changes and role definitions also keeps delegation decisions
// consistent when a grantor is being disabled or loses a role concurrently.
import type { DbClient } from "@pcms/core";
import { AuthError } from "./errors.js";

export async function lockRoleChanges(tx: DbClient): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('pcms:auth:role-changes'))");
}

/**
 * Throws AUTH_LAST_OWNER_PROTECTED when excluding `excludingUserId` would
 * leave the installation without an active OWNER. Callers pass the id whose
 * OWNER-ness is about to be removed (role revoke or disable).
 */
export async function assertNotLastActiveOwner(
  tx: DbClient,
  excludingUserId: string,
): Promise<void> {
  await lockRoleChanges(tx);
  const held = await tx.query(
    `SELECT 1 FROM auth_user_roles r JOIN users u ON u.id = r.user_id
     WHERE r.role_key = 'OWNER' AND u.status = 'ACTIVE' AND u.id = $1`,
    [excludingUserId],
  );
  if (held.rows.length === 0) return;

  const result = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM auth_user_roles r
     JOIN users u ON u.id = r.user_id
     WHERE r.role_key = 'OWNER' AND u.status = 'ACTIVE' AND u.id <> $1`,
    [excludingUserId],
  );
  const remaining = Number.parseInt(result.rows[0]?.n ?? "0", 10);
  if (remaining === 0) {
    throw new AuthError(
      "AUTH_LAST_OWNER_PROTECTED",
      "cannot remove or disable the last active OWNER",
      409,
    );
  }
}

/** True when at least one ACTIVE user holds the OWNER role. */
export async function hasActiveOwner(db: DbClient): Promise<boolean> {
  const result = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM auth_user_roles r
     JOIN users u ON u.id = r.user_id
     WHERE r.role_key = 'OWNER' AND u.status = 'ACTIVE'`,
  );
  return Number.parseInt(result.rows[0]?.n ?? "0", 10) > 0;
}

/**
 * Guard for bootstrap: `create-owner` is only permitted while the
 * installation has no active OWNER yet (spec §10).
 */
export async function assertNoActiveOwner(db: DbClient): Promise<void> {
  if (await hasActiveOwner(db)) {
    throw new AuthError(
      "AUTH_LAST_OWNER_PROTECTED",
      "an active OWNER already exists; use the normal user-management flows",
      409,
    );
  }
}
