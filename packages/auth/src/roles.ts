// Role management & permission resolution (PCMS-AUTH-T015/T016/T017/T018;
// Auth spec §38–§47).
//
// Roles are permission bundles. Built-in roles are code-defined immutable
// templates (permissions.ts); custom roles store their explicit permission
// set in the database and can only grant registered keys. Effective user
// permissions are the union over assigned roles, intersected with the
// registry at resolution time — an unknown key can never leak through, and
// a registry append never silently broadens a stored custom role (§47).
import type { DbClient, DbPool } from "@pcms/core";
import type { ActorType } from "./actor.js";
import { AuthError } from "./errors.js";
import { assertNotLastActiveOwner, lockRoleChanges } from "./owner-invariant.js";
import {
  assertAllRegistered,
  BUILTIN_ROLE_BUNDLES,
  BUILTIN_ROLE_KEYS,
  type BuiltinRoleKey,
  builtinRolePermissions,
  isRegisteredPermission,
} from "./permissions.js";
import {
  recordSecurityEvent,
  type SecurityEventSink,
  type SecurityTransport,
} from "./security-events.js";

export interface RoleRecord {
  readonly key: string;
  readonly name: string;
  readonly builtin: boolean;
  readonly immutable: boolean;
  readonly createdAt: Date;
  readonly permissions: readonly string[];
}

export interface CreateCustomRoleData {
  /** Short machine key, e.g. "REVIEWER" (1–64 chars, A–Z/0-9/_). */
  key: string;
  name: string;
  permissions: readonly string[];
}

/** Built by trusted application code or the host-local operator CLI. */
export interface RoleChangeContext {
  readonly actorType: ActorType;
  readonly actorId: string;
  readonly transport: SecurityTransport;
  readonly reason: string;
  readonly permissions?: ReadonlySet<string>;
}

export interface RoleService {
  listRoles(): Promise<RoleRecord[]>;
  findRole(roleKey: string): Promise<RoleRecord | null>;
  userRoleKeys(userId: string, db?: DbClient): Promise<string[]>;
  /** Union of all assigned role bundles; registry-checked (default deny). */
  userPermissions(userId: string, db?: DbClient): Promise<ReadonlySet<string>>;
  assertCanAdministerUser(
    tx: DbClient,
    userId: string,
    context: RoleChangeContext,
    allowSelf?: boolean,
  ): Promise<void>;
  assignRole(userId: string, roleKey: string, context: RoleChangeContext): Promise<void>;
  assignInitialRole(
    tx: DbClient,
    userId: string,
    roleKey: string,
    context: RoleChangeContext,
    sink?: SecurityEventSink | null,
  ): Promise<void>;
  removeRole(userId: string, roleKey: string, context: RoleChangeContext): Promise<void>;
  createCustomRole(data: CreateCustomRoleData, context: RoleChangeContext): Promise<RoleRecord>;
  updateCustomRole(
    roleKey: string,
    patch: { name?: string; permissions?: readonly string[] },
    context: RoleChangeContext,
  ): Promise<RoleRecord>;
  deleteCustomRole(roleKey: string, context: RoleChangeContext): Promise<void>;
}

const ROLE_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

type RoleRow = {
  key: string;
  name: string;
  builtin: boolean;
  immutable: boolean;
  created_at: Date;
  created_by: string | null;
};

type RolePermissionRow = { permission_key: string };

async function customPermissions(db: DbClient, roleKey: string): Promise<string[]> {
  const result = await db.query<RolePermissionRow>(
    "SELECT permission_key FROM auth_role_permissions WHERE role_key = $1 ORDER BY permission_key",
    [roleKey],
  );
  return result.rows.map((row) => row.permission_key);
}

const STAFF_PERMISSIONS = new Set(
  Object.values(BUILTIN_ROLE_BUNDLES).flatMap((permissions) =>
    permissions === "ALL" ? [] : permissions,
  ),
);
const BASIC_PERMISSIONS = new Set(BUILTIN_ROLE_BUNDLES.AUTHOR);
const IDENTITY_ADMIN_PERMISSIONS = new Set(["users.manage", "roles.manage", "tokens.manage"]);

async function roleKeys(db: DbClient, userId: string): Promise<string[]> {
  const result = await db.query<{ role_key: string }>(
    "SELECT role_key FROM auth_user_roles WHERE user_id = $1 ORDER BY role_key",
    [userId],
  );
  return result.rows.map((row) => row.role_key);
}

async function permissionsFor(db: DbClient, keys: readonly string[]): Promise<ReadonlySet<string>> {
  const effective = new Set<string>();
  for (const role of keys) {
    const permissions = (BUILTIN_ROLE_KEYS as readonly string[]).includes(role)
      ? builtinRolePermissions(role as BuiltinRoleKey)
      : await customPermissions(db, role);
    for (const permission of permissions) {
      if (isRegisteredPermission(permission)) effective.add(permission);
    }
  }
  return effective;
}

type RoleAuthority = "owner" | ReadonlySet<string>;

async function readRoleAuthority(tx: DbClient, context: RoleChangeContext): Promise<RoleAuthority> {
  if (context.actorType === "OPERATOR" && context.transport === "operator") return "owner";
  if (context.actorType === "USER") {
    const active = await tx.query("SELECT 1 FROM users WHERE id = $1 AND status = 'ACTIVE'", [
      context.actorId,
    ]);
    if (active.rows.length === 0) {
      throw new AuthError("AUTH_PERMISSION_DENIED", "active local user is required", 403);
    }
    const keys = await roleKeys(tx, context.actorId);
    return keys.includes("OWNER") ? "owner" : permissionsFor(tx, keys);
  }
  if (context.actorType === "SERVICE_ACCOUNT" && context.permissions !== undefined)
    return context.permissions;
  throw new AuthError("AUTH_PERMISSION_DENIED", "local role authority is required", 403);
}

function assertRoleAuthority(
  authority: RoleAuthority,
  requiredPermission: "roles.manage" | "users.manage",
  key?: string,
  custom?: readonly string[],
): void {
  if (authority === "owner") return;
  if (
    key === "OWNER" ||
    key === "ADMIN" ||
    custom?.some(
      (permission) =>
        !STAFF_PERMISSIONS.has(permission) || IDENTITY_ADMIN_PERMISSIONS.has(permission),
    )
  ) {
    throw new AuthError("AUTH_PERMISSION_DENIED", "OWNER role is required for this change", 403);
  }
  const granted =
    custom ?? (key === undefined ? [] : builtinRolePermissions(key as BuiltinRoleKey));
  if (
    !authority.has(requiredPermission) ||
    granted.some(
      (permission) =>
        !authority.has(permission) ||
        (custom !== undefined &&
          !BASIC_PERMISSIONS.has(permission) &&
          !authority.has("roles.manage")),
    )
  ) {
    throw new AuthError(
      "AUTH_PERMISSION_DENIED",
      "local role authority does not allow this change",
      403,
    );
  }
}

async function requireRoleAuthority(
  tx: DbClient,
  context: RoleChangeContext,
  key: string,
  custom: readonly string[] | undefined,
  requiredPermission: "roles.manage" | "users.manage",
): Promise<void> {
  assertRoleAuthority(await readRoleAuthority(tx, context), requiredPermission, key, custom);
}

async function checkedRole(
  tx: DbClient,
  key: string,
  context: RoleChangeContext,
  requiredPermission: "roles.manage" | "users.manage",
): Promise<void> {
  const row = (await tx.query<RoleRow>("SELECT * FROM auth_roles WHERE key = $1", [key])).rows[0];
  if (row === undefined) {
    throw new AuthError("AUTH_VALIDATION", `unknown role "${key}"`, 404);
  }
  const custom = row.builtin ? undefined : await customPermissions(tx, key);
  await requireRoleAuthority(tx, context, key, custom, requiredPermission);
}

async function auditRoleChange(
  tx: DbClient,
  context: RoleChangeContext,
  userId: string,
  key: string,
  type: "ROLE_ASSIGNED" | "ROLE_REMOVED",
  sink?: SecurityEventSink | null,
): Promise<void> {
  await recordSecurityEvent(tx, sink, {
    type,
    actorType: context.actorType,
    actorId: context.actorId,
    subjectType: "user",
    subjectId: userId,
    transport: context.transport,
    metadata: {
      role: key,
      reason: context.reason,
      ...(context.transport === "operator" ? { source: "local_cli" } : {}),
    },
  });
}

export function createRoleService(pool: DbPool): RoleService {
  async function assignWithin(
    tx: DbClient,
    userId: string,
    roleKey: string,
    context: RoleChangeContext,
    requiredPermission: "roles.manage" | "users.manage",
    sink?: SecurityEventSink | null,
  ): Promise<void> {
    await lockRoleChanges(tx);
    await checkedRole(tx, roleKey, context, requiredPermission);
    const result = await tx.query(
      `INSERT INTO auth_user_roles (user_id, role_key, granted_by)
       VALUES ($1, $2, $3) ON CONFLICT (user_id, role_key) DO NOTHING`,
      [userId, roleKey, `${context.actorType}:${context.actorId}`],
    );
    if (result.rowCount !== 0)
      await auditRoleChange(tx, context, userId, roleKey, "ROLE_ASSIGNED", sink);
  }

  const service: RoleService = {
    async listRoles(): Promise<RoleRecord[]> {
      const rows = await pool.query<RoleRow>(
        "SELECT * FROM auth_roles ORDER BY builtin DESC, key ASC",
      );
      const roles: RoleRecord[] = [];
      for (const row of rows.rows) {
        roles.push({
          key: row.key,
          name: row.name,
          builtin: row.builtin,
          immutable: row.immutable,
          createdAt: row.created_at,
          permissions: row.builtin
            ? builtinRolePermissions(row.key as BuiltinRoleKey)
            : await customPermissions(pool, row.key),
        });
      }
      return roles;
    },

    async findRole(roleKey: string): Promise<RoleRecord | null> {
      const result = await pool.query<RoleRow>("SELECT * FROM auth_roles WHERE key = $1", [
        roleKey,
      ]);
      const row = result.rows[0];
      if (row === undefined) return null;
      return {
        key: row.key,
        name: row.name,
        builtin: row.builtin,
        immutable: row.immutable,
        createdAt: row.created_at,
        permissions: row.builtin
          ? builtinRolePermissions(row.key as BuiltinRoleKey)
          : await customPermissions(pool, row.key),
      };
    },

    async userRoleKeys(userId, db = pool) {
      return roleKeys(db, userId);
    },

    async userPermissions(userId, db = pool) {
      return permissionsFor(db, await roleKeys(db, userId));
    },

    async assertCanAdministerUser(tx, userId, context, allowSelf) {
      await lockRoleChanges(tx);
      const authority = await readRoleAuthority(tx, context);
      assertRoleAuthority(authority, "users.manage");
      if (
        authority === "owner" ||
        (allowSelf === true && context.actorType === "USER" && context.actorId === userId)
      )
        return;
      for (const key of await roleKeys(tx, userId)) {
        const custom = (BUILTIN_ROLE_KEYS as readonly string[]).includes(key)
          ? undefined
          : await customPermissions(tx, key);
        assertRoleAuthority(authority, "users.manage", key, custom);
      }
    },

    async assignRole(userId, roleKey, context) {
      await pool.withTransaction((tx) =>
        assignWithin(tx, userId, roleKey, context, "roles.manage"),
      );
    },

    async assignInitialRole(tx, userId, roleKey, context, sink) {
      await assignWithin(tx, userId, roleKey, context, "users.manage", sink);
    },

    async removeRole(userId, roleKey, context) {
      await pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        await checkedRole(tx, roleKey, context, "roles.manage");
        if (roleKey === "OWNER") {
          await assertNotLastActiveOwner(tx, userId);
        }
        const result = await tx.query(
          "DELETE FROM auth_user_roles WHERE user_id = $1 AND role_key = $2",
          [userId, roleKey],
        );
        if (result.rowCount === 0) {
          throw new AuthError("AUTH_VALIDATION", "role assignment not found", 404);
        }
        await auditRoleChange(tx, context, userId, roleKey, "ROLE_REMOVED");
      });
    },

    async createCustomRole(
      data: CreateCustomRoleData,
      context: RoleChangeContext,
    ): Promise<RoleRecord> {
      const key = data.key.trim();
      if (!ROLE_KEY_RE.test(key)) {
        throw new AuthError("AUTH_VALIDATION", "role key must match [A-Z][A-Z0-9_]{0,63}");
      }
      if ((BUILTIN_ROLE_KEYS as readonly string[]).includes(key)) {
        throw new AuthError("AUTH_VALIDATION", `"${key}" is a reserved built-in role`);
      }
      const name = data.name.trim();
      if (name.length === 0 || name.length > 200) {
        throw new AuthError("AUTH_VALIDATION", "role name must be 1–200 characters");
      }
      assertAllRegistered(data.permissions); // fail-secure against forged keys

      await pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        await requireRoleAuthority(tx, context, key, data.permissions, "roles.manage");
        await tx.query(
          "INSERT INTO auth_roles (key, name, builtin, immutable, created_by) VALUES ($1, $2, false, false, $3)",
          [key, name, `${context.actorType}:${context.actorId}`],
        );
        for (const permission of new Set(data.permissions)) {
          await tx.query(
            "INSERT INTO auth_role_permissions (role_key, permission_key) VALUES ($1, $2)",
            [key, permission],
          );
        }
      });
      const created = await service.findRole(key);
      if (created === null) throw new AuthError("AUTH_VALIDATION", "role creation failed");
      return created;
    },

    async updateCustomRole(roleKey, patch, context): Promise<RoleRecord> {
      await pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        const existing = await tx.query<RoleRow>("SELECT * FROM auth_roles WHERE key = $1", [
          roleKey,
        ]);
        const row = existing.rows[0];
        if (row === undefined) throw new AuthError("AUTH_VALIDATION", "role not found", 404);
        if (row.builtin || row.immutable) {
          throw new AuthError("AUTH_VALIDATION", "built-in roles are immutable", 409);
        }
        await requireRoleAuthority(
          tx,
          context,
          roleKey,
          await customPermissions(tx, roleKey),
          "roles.manage",
        );
        if (patch.name !== undefined) {
          const name = patch.name.trim();
          if (name.length === 0 || name.length > 200) {
            throw new AuthError("AUTH_VALIDATION", "role name must be 1–200 characters");
          }
          await tx.query("UPDATE auth_roles SET name = $2 WHERE key = $1", [roleKey, name]);
        }
        if (patch.permissions !== undefined) {
          assertAllRegistered(patch.permissions);
          await requireRoleAuthority(tx, context, roleKey, patch.permissions, "roles.manage");
          await tx.query("DELETE FROM auth_role_permissions WHERE role_key = $1", [roleKey]);
          for (const permission of new Set(patch.permissions)) {
            await tx.query(
              "INSERT INTO auth_role_permissions (role_key, permission_key) VALUES ($1, $2)",
              [roleKey, permission],
            );
          }
        }
      });
      const updated = await service.findRole(roleKey);
      if (updated === null) throw new AuthError("AUTH_VALIDATION", "role not found", 404);
      return updated;
    },

    async deleteCustomRole(roleKey: string, context: RoleChangeContext): Promise<void> {
      await pool.withTransaction(async (tx) => {
        await lockRoleChanges(tx);
        const existing = await tx.query<RoleRow>("SELECT * FROM auth_roles WHERE key = $1", [
          roleKey,
        ]);
        const row = existing.rows[0];
        if (row === undefined) throw new AuthError("AUTH_VALIDATION", "role not found", 404);
        if (row.builtin || row.immutable) {
          throw new AuthError("AUTH_VALIDATION", "built-in roles are immutable", 409);
        }
        await requireRoleAuthority(
          tx,
          context,
          roleKey,
          await customPermissions(tx, roleKey),
          "roles.manage",
        );
        const assigned = await tx.query(
          "SELECT 1 FROM auth_user_roles WHERE role_key = $1 LIMIT 1",
          [roleKey],
        );
        if (assigned.rows.length > 0) {
          throw new AuthError(
            "AUTH_VALIDATION",
            "role is still assigned to users; unassign it first",
            409,
          );
        }
        await tx.query("DELETE FROM auth_roles WHERE key = $1", [roleKey]);
      });
    },
  };

  return service;
}
