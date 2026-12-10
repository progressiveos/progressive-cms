// Local operator recovery commands (PCMS-AUTH-T026; Auth spec §10/§26/§62/
// §63).
//
// `cms user …`, `cms session revoke-all`, `cms token issue`, `cms token
// revoke` — break-glass capabilities requiring LOCAL operator access to the
// deployment's config, secrets and database. Not a universal backdoor: no
// hidden HTTP endpoint, no master password; the operator can only do what
// the machine's admin could already do, and every action writes a security
// audit event with the OPERATOR actor. Passwords arrive via stdin (never
// argv — process listings are readable by every local user).
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import {
  AGENT_SCOPE_PRESETS,
  AuthError,
  bootstrapAgentAccess,
  createMachineIdentityService,
  createPasswordCredentialService,
  createPasswordPolicy,
  createProvisioningService,
  createRoleService,
  createSessionService,
  createThrottleService,
  createTotpService,
  createUserIdentityService,
  listUsers,
  recordSecurityEvent,
  type RoleChangeContext,
  type ServiceAccountRecord,
} from "@pcms/auth";
import {
  buildDbConnectionInfo,
  createDbPool,
  type DbClient,
  type DbPool,
  type AppConfig,
  isStableId,
  loadConfig,
  loadSecrets,
} from "@pcms/core";

export interface UserAdminInvocation {
  readonly args: readonly string[];
  readonly env?: Record<string, string | undefined>;
  readonly cwd?: string;
  /** Test injection: replaces reading stdin for password prompts. */
  readonly stdin?: string;
}

export interface UserAdminResult {
  readonly exitCode: 0 | 1 | 2;
  readonly stdout: string;
  readonly stderr: string;
}

export async function userAdmin(invocation: UserAdminInvocation): Promise<UserAdminResult> {
  const [group, operation, ...tail] = invocation.args;
  const nested =
    group === "role" || group === "password" || group === "mfa" || group === "identity";
  const command = nested ? `${group} ${operation ?? ""}` : group;
  const rest = nested ? tail : invocation.args.slice(1);

  switch (command) {
    case "list":
      return runWithPool(invocation, rest, async (services, flags) => {
        const limit = readNumberFlag(flags.limit, "limit", 100, 1, 100);
        const offset = readNumberFlag(flags.offset, "offset", 0, 0, Number.MAX_SAFE_INTEGER);
        const users = await listUsers(services.pool, limit, offset, flags.search);
        return ok({ users }, flags.json === true);
      });
    case "show":
      return runWithPool(invocation, rest, (services, flags) => showUser(services, flags), 1);
    case "create":
      return runWithPool(invocation, rest, (services, flags) =>
        createUser(services, flags, invocation.stdin),
      );
    case "create-owner":
      return runWithPool(invocation, rest, (services, flags) =>
        createOwner(services, flags, invocation.stdin),
      );
    case "update":
      return runWithPool(invocation, rest, (services, flags) => updateUser(services, flags), 1);
    case "archive":
    case "delete":
      return runWithPool(
        invocation,
        rest,
        (services, flags) => archiveOrDelete(services, flags, command),
        1,
      );
    case "reset-password":
    case "password reset":
      return runWithPool(
        invocation,
        rest,
        (services, flags) => resetPassword(services, flags, invocation.stdin),
        1,
      );
    case "disable":
    case "enable":
      return runWithPool(
        invocation,
        rest,
        (services, flags) => setUserStatus(services, flags, command === "disable"),
        1,
      );
    case "disable-mfa":
    case "mfa reset":
      return runWithPool(invocation, rest, (services, flags) => disableMfa(services, flags), 1);
    case "role list":
      return runWithPool(invocation, rest, (services, flags) => listUserRoles(services, flags), 1);
    case "role grant":
    case "role revoke":
      return runWithPool(
        invocation,
        rest,
        (services, flags) => changeUserRole(services, flags, command === "role revoke"),
        2,
      );
    case "identity show":
    case "identity link":
    case "identity unlink":
      return runWithPool(
        invocation,
        rest,
        (services, flags) => identityCommand(services, flags, command),
        1,
      );
    default:
      return usage();
  }
}

export async function sessionAdmin(invocation: UserAdminInvocation): Promise<UserAdminResult> {
  const [subcommand, ...rest] = invocation.args;
  if (subcommand !== "revoke-all") return sessionUsage();
  return runWithPool(
    invocation,
    rest,
    async (services, flags) => {
      const user = await lookupUser(services, flags);
      const context = operatorContext(flags, "local_session_revocation");
      const revoked = await services.pool.withTransaction(async (db) => {
        const count = await services.sessions.revokeAllForUser(user.id, context.reason, db);
        await recordOperatorEvent(db, context, "OPERATOR_SESSIONS_REVOKED", user.id);
        return count;
      });
      return ok({ revoked }, flags.json === true);
    },
    1,
  );
}

export async function tokenAdmin(invocation: UserAdminInvocation): Promise<UserAdminResult> {
  const [subcommand, ...rest] = invocation.args;
  if (subcommand === "issue")
    return runWithPool(invocation, rest, async (services, flags) => issueToken(services, flags));
  if (subcommand === "bootstrap")
    return runWithPool(invocation, rest, async (services, flags) => {
      const ttlHours = flags["ttl-hours"] === undefined ? undefined : Number(flags["ttl-hours"]);
      if (
        ttlHours !== undefined &&
        (!Number.isInteger(ttlHours) || ttlHours < 1 || ttlHours > 8760)
      )
        throw new Error("--ttl-hours must be an integer between 1 and 8760");
      const result = await bootstrapAgentAccess(services.pool, {
        ...(flags.rotate === true ? { rotate: true } : {}),
        ...(ttlHours === undefined ? {} : { ttlHours }),
      });
      const payload = {
        profile: result.profile,
        account_id: result.account_id,
        token_id: result.token_id,
        created: result.created,
        ...(result.raw_secret === undefined ? {} : { raw_secret: result.raw_secret }),
        expires_at: result.expires_at,
        scopes: [...result.scopes],
      };
      if (flags.json === true) return ok(payload, true);
      const lines = Object.entries(payload).map(
        ([key, value]) => `${key}: ${Array.isArray(value) ? value.join(",") : String(value)}`,
      );
      return {
        exitCode: 0,
        stdout: `${["ok", ...lines].join("\n")}\n`,
        stderr:
          result.raw_secret === undefined
            ? ""
            : "the secret is stored only as a SHA-256 hash and cannot be shown again — copy it now\n",
      };
    });
  if (subcommand !== "revoke") return tokenUsage();
  return runWithPool(invocation, rest, async (services, flags) => {
    const tokenId = flags["token-id"];
    if (tokenId === undefined) throw new Error("--token-id is required");
    await services.machines.revokeAccessToken(tokenId, "operator:token revoke");
    return ok({ revoked: tokenId }, flags.json === true);
  });
}

// Owner policy (pinned by tests/auth/agent-scope-presets.test.ts): agents
// never self-escalate (tokens.manage), never mutate identity (users/roles
// manage), never touch lead/interaction PII, refund money movement, privacy
// actions or skill management. Read-shaped users.read/roles.read stay legal
// (readonly_diagnostics ships them by design). The five scenario presets are
// pre-screened — this guard is what structurally refuses the `all` preset
// here. Broader grants stay with the Admin issuer, where the owner-role gate
// applies.
const OPERATOR_CLI_FORBIDDEN_AGENT_SCOPES: ReadonlySet<string> = new Set([
  "tokens.manage",
  "users.manage",
  "roles.manage",
  "interactions.read",
  "interactions.manage",
  "interactions.export",
  "leads.read",
  "leads.manage",
  "leads.export",
  "payments.refund",
  "privacy.manage",
  "skills.manage",
]);

async function issueToken(services: Services, flags: FlagMap): Promise<UserAdminResult> {
  const name = flags.name?.trim();
  const presetKey = flags.preset;
  if (name === undefined || presetKey === undefined)
    throw new Error("--name and --preset are required");
  const preset = AGENT_SCOPE_PRESETS[presetKey];
  if (preset === undefined)
    throw new Error(
      `unknown preset "${presetKey}"; available: ${Object.keys(AGENT_SCOPE_PRESETS).join(", ")}`,
    );
  const reserved = [...preset].filter((scope) => OPERATOR_CLI_FORBIDDEN_AGENT_SCOPES.has(scope));
  if (reserved.length > 0)
    throw new Error(
      `preset "${presetKey}" carries operator-reserved scopes (${reserved.join(", ")}); issue it from the Admin instead`,
    );
  const ttlHours = flags["ttl-hours"] === undefined ? 8760 : Number(flags["ttl-hours"]);
  if (!Number.isInteger(ttlHours) || ttlHours < 1 || ttlHours > 8760)
    throw new Error("--ttl-hours must be an integer between 1 and 8760");
  const account = await resolveAgentServiceAccount(services, name, preset, flags);
  const issued = await services.machines.createAccessToken({
    serviceAccountId: account.id,
    scopes: preset,
    ttlMilliseconds: ttlHours * 3_600_000,
    ...(flags.site === undefined ? {} : { siteKey: flags.site }),
    ...(flags.environment === undefined ? {} : { environment: flags.environment }),
    ...(flags.description === undefined ? {} : { description: flags.description }),
    createdBy: "operator:cli",
  });
  const payload = {
    token_id: issued.token.id,
    prefix: issued.token.prefix,
    raw_secret: issued.rawSecret,
    expires_at: issued.token.expiresAt?.toISOString() ?? null,
    scopes: [...issued.token.scopes],
  };
  if (flags.json === true) return ok(payload, true);
  return {
    exitCode: 0,
    stdout: `${[
      "ok",
      `token_id: ${payload.token_id}`,
      `prefix: ${payload.prefix}`,
      `token: ${payload.raw_secret}`,
      `expires_at: ${payload.expires_at ?? "never"}`,
      `scopes: ${payload.scopes.join(",")}`,
    ].join("\n")}\n`,
    stderr: "the secret is stored only as a SHA-256 hash and cannot be shown again — copy it now\n",
  };
}

async function resolveAgentServiceAccount(
  services: Services,
  name: string,
  preset: readonly string[],
  flags: FlagMap,
): Promise<ServiceAccountRecord> {
  const existing = (await services.machines.listServiceAccounts()).find(
    (account) => account.name === name && account.status === "ENABLED",
  );
  if (existing !== undefined) {
    // Re-issue on the same agent identity; a different allowance means the
    // Admin manages that account, and the CLI must not silently widen it.
    const sameAllowance =
      existing.allowedScopes !== null &&
      [...existing.allowedScopes].sort().join(",") === [...preset].sort().join(",");
    if (!sameAllowance)
      throw new Error(
        `service account "${name}" already exists with a different allowance; manage it from the Admin`,
      );
    return existing;
  }
  return services.machines.createServiceAccount({
    name,
    purpose: flags.purpose ?? "agent bootstrap token (cms token issue)",
    allowedScopes: preset,
    createdBy: "operator:cli",
  });
}

interface Services {
  pool: DbPool;
  config: AppConfig;
  users: ReturnType<typeof createUserIdentityService>;
  sessions: ReturnType<typeof createSessionService>;
  machines: ReturnType<typeof createMachineIdentityService>;
}

const VALUE_FLAGS = [
  "email",
  "name",
  "id",
  "role",
  "reason",
  "issuer",
  "search",
  "limit",
  "offset",
  "config",
  "token-id",
  "preset",
  "purpose",
  "ttl-hours",
  "site",
  "environment",
  "description",
] as const;
type ValueFlag = (typeof VALUE_FLAGS)[number];

type FlagMap = Partial<Record<ValueFlag, string>> & {
  json?: boolean;
  rotate?: boolean;
  yes?: boolean;
  positionals: string[];
};

async function runWithPool(
  invocation: UserAdminInvocation,
  args: readonly string[],
  work: (services: Services, flags: FlagMap) => Promise<UserAdminResult>,
  positionals = 0,
): Promise<UserAdminResult> {
  let flags: FlagMap;
  try {
    flags = parseFlags(args, positionals);
  } catch (error) {
    return { exitCode: 2, stdout: "", stderr: `error: ${(error as Error).message}\n` };
  }
  const env = invocation.env ?? process.env;
  const cwd = invocation.cwd ?? process.cwd();
  let pool: DbPool | null = null;
  try {
    const config = loadConfig(
      flags.config === undefined ? { env, cwd } : { file: flags.config, env, cwd },
    );
    const dbSecrets = Object.fromEntries(
      Object.entries(config.secrets).filter(([name]) => name === config.db.passwordSecretRef),
    );
    const secrets = loadSecrets(dbSecrets, env);
    pool = createDbPool({ connectionInfo: buildDbConnectionInfo(config.db, secrets), max: 1 });
    const services: Services = {
      pool,
      config,
      users: createUserIdentityService(pool),
      sessions: createSessionService(pool, {
        securitySink: null,
      }),
      machines: createMachineIdentityService(pool),
    };
    return await work(services, flags);
  } catch (error) {
    const rawCode = (error as { code?: unknown } | null)?.code;
    const databaseError = typeof rawCode === "string" && /^[0-9A-Z]{5}$/.test(rawCode);
    const message = databaseError
      ? "database rejected the operation"
      : error instanceof Error
        ? error.message
        : "operator command failed";
    const code = error instanceof AuthError ? error.code : "OPERATOR_COMMAND_FAILED";
    if (flags.json === true) {
      return {
        exitCode: 1,
        stdout: `${JSON.stringify({ ok: false, code, error: message }, null, 2)}\n`,
        stderr: "",
      };
    }
    return { exitCode: 1, stdout: "", stderr: `error: ${message}\n` };
  } finally {
    if (pool !== null) await pool.end();
  }
}

async function lookupUser(services: Services, flags: FlagMap) {
  const id = flags.positionals[0] ?? flags.id;
  let user: Awaited<ReturnType<Services["users"]["findUserById"]>>;
  if (id !== undefined) {
    if (!isStableId(id)) throw new AuthError("AUTH_VALIDATION", "invalid user ID");
    user = await services.users.findUserById(id);
  } else {
    if (flags.email === undefined)
      throw new AuthError("AUTH_VALIDATION", "user ID or --email is required");
    user = (await services.users.findUserByEmail(flags.email))?.user ?? null;
  }
  if (user === null) throw new AuthError("AUTH_VALIDATION", "user not found", 404);
  return user;
}

function operatorContext(flags: FlagMap, fallbackReason: string): RoleChangeContext {
  const reason = flags.reason ?? fallbackReason;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(reason)) {
    throw new AuthError("AUTH_VALIDATION", "--reason must be a short non-secret reason code");
  }
  return {
    actorType: "OPERATOR",
    actorId: `operator:uid:${process.getuid?.() ?? "unknown"}`,
    transport: "operator",
    reason,
  };
}

async function recordOperatorEvent(
  db: DbClient,
  context: RoleChangeContext,
  type: Parameters<typeof recordSecurityEvent>[2]["type"],
  userId: string,
): Promise<void> {
  await recordSecurityEvent(db, null, {
    type,
    actorType: context.actorType,
    actorId: context.actorId,
    subjectType: "user",
    subjectId: userId,
    transport: context.transport,
    metadata: { source: "local_cli", reason: context.reason },
  });
}

async function confirmDestructive(flags: FlagMap, action: string): Promise<void> {
  if (flags.yes === true) return;
  if (!process.stdin.isTTY || !process.stderr.isTTY || flags.json === true) {
    throw new AuthError(
      "AUTH_VALIDATION",
      `${action} requires --yes outside an interactive terminal`,
    );
  }
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await prompt.question(`${action}? Type yes to confirm: `);
    if (answer.trim().toLowerCase() !== "yes") {
      throw new AuthError("AUTH_VALIDATION", "operation cancelled");
    }
  } finally {
    prompt.close();
  }
}

function readNumberFlag(
  value: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new AuthError("AUTH_VALIDATION", `--${name} is out of range`);
  }
  return number;
}

function provisioningFor(services: Services) {
  return createProvisioningService(services.pool, {
    users: services.users,
    passwords: createPasswordCredentialService(services.pool),
    policy: createPasswordPolicy(),
    roles: createRoleService(services.pool),
  });
}

async function createUser(
  services: Services,
  flags: FlagMap,
  stdin?: string,
): Promise<UserAdminResult> {
  if (flags.email === undefined || flags.name === undefined || flags.role === undefined) {
    throw new AuthError("AUTH_VALIDATION", "--email, --name and --role are required");
  }
  const creator = operatorContext(flags, "local_user_creation");
  const user = await provisioningFor(services).createUserWithPassword({
    displayName: flags.name,
    email: flags.email,
    roleKey: flags.role,
    password: readPassword(stdin, "initial password"),
    creator,
  });
  return ok({ user_id: user.id }, flags.json === true);
}

async function showUser(services: Services, flags: FlagMap): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const email = await services.users.primaryEmail(user.id);
  return ok({ user: { ...user, primaryEmail: email?.emailDisplay ?? null } }, flags.json === true);
}

async function updateUser(services: Services, flags: FlagMap): Promise<UserAdminResult> {
  if (flags.positionals[0] === undefined && flags.id === undefined) {
    throw new AuthError("AUTH_VALIDATION", "user ID is required for profile changes");
  }
  const user = await lookupUser(services, flags);
  if (flags.name === undefined && flags.email === undefined) {
    throw new AuthError("AUTH_VALIDATION", "--name or --email is required");
  }
  const context = operatorContext(flags, "local_profile_update");
  await services.pool.withTransaction(async (db) => {
    await services.users.updateUser(
      user.id,
      {
        ...(flags.name === undefined ? {} : { displayName: flags.name }),
        ...(flags.email === undefined ? {} : { primaryEmail: flags.email }),
      },
      db,
    );
    await recordOperatorEvent(db, context, "USER_UPDATED", user.id);
  });
  return ok({ updated: user.id }, flags.json === true);
}

async function archiveOrDelete(
  services: Services,
  flags: FlagMap,
  command: "archive" | "delete",
): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const context = operatorContext(
    flags,
    command === "archive" ? "local_user_archive" : "local_user_delete",
  );
  await confirmDestructive(flags, `${command} user ${user.id}`);
  return services.pool.withTransaction(async (db) => {
    if (command === "archive") {
      await services.users.disableUser(user.id, db);
      await services.sessions.revokeAllForUser(user.id, context.reason, db);
      await recordOperatorEvent(db, context, "USER_ARCHIVED", user.id);
      return ok({ archived: user.id }, flags.json === true);
    }
    await services.users.deleteUser(user.id, db);
    await recordOperatorEvent(db, context, "USER_DELETED", user.id);
    return ok({ deleted: user.id }, flags.json === true);
  });
}

async function listUserRoles(services: Services, flags: FlagMap): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const roles = createRoleService(services.pool);
  return ok(
    {
      user_id: user.id,
      roles: await roles.userRoleKeys(user.id),
      permissions: [...(await roles.userPermissions(user.id))].sort(),
    },
    flags.json === true,
  );
}

async function changeUserRole(
  services: Services,
  flags: FlagMap,
  revoke: boolean,
): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const role = flags.positionals[1] ?? flags.role;
  if (role === undefined) throw new AuthError("AUTH_VALIDATION", "role key is required");
  const context = operatorContext(flags, revoke ? "local_role_revocation" : "local_role_grant");
  const roles = createRoleService(services.pool);
  if (revoke) await roles.removeRole(user.id, role, context);
  else await roles.assignRole(user.id, role, context);
  return ok(
    { user_id: user.id, role, action: revoke ? "revoked" : "granted" },
    flags.json === true,
  );
}

async function identityCommand(
  services: Services,
  flags: FlagMap,
  command: "identity show" | "identity link" | "identity unlink",
): Promise<UserAdminResult> {
  const { createOperatorOidcLink, listUserOidcIdentities, unlinkUserOidcIdentity } = await import(
    "@pcms/auth"
  );
  const user = await lookupUser(services, flags);
  if (command === "identity show") {
    return ok(
      { user_id: user.id, identities: await listUserOidcIdentities(services.pool, user.id) },
      flags.json === true,
    );
  }
  if (command === "identity link") {
    const publicOrigin = services.config.auth?.oidc?.publicOrigin;
    if (publicOrigin === undefined)
      throw new AuthError("AUTH_VALIDATION", "OIDC is not configured");
    const { actorId, reason } = operatorContext(flags, "local_identity_link");
    return ok(
      await createOperatorOidcLink(services.pool, {
        userId: user.id,
        publicOrigin,
        actorId,
        reason,
      }),
      flags.json === true,
    );
  }
  const { actorId, reason } = operatorContext(flags, "local_identity_unlink");
  await confirmDestructive(flags, `unlink the federated identity of user ${user.id}`);
  return ok(
    await unlinkUserOidcIdentity(services.pool, {
      userId: user.id,
      actorId,
      reason,
      ...(flags.issuer === undefined ? {} : { issuer: flags.issuer }),
    }),
    flags.json === true,
  );
}

async function createOwner(
  services: Services,
  flags: FlagMap,
  stdin: string | undefined,
): Promise<UserAdminResult> {
  const email = flags.email;
  const name = flags.name;
  if (email === undefined || name === undefined) {
    throw new Error("--email and --name are required");
  }
  const password = readPassword(stdin, "owner password");

  const { actorId, reason } = operatorContext(flags, "first_local_owner");
  const owner = await provisioningFor(services).bootstrapOwner({
    displayName: name,
    email,
    password,
    actorId,
    reason,
  });
  return ok({ "owner id": owner.id, email }, flags.json === true);
}

async function resetPassword(
  services: Services,
  flags: FlagMap,
  stdin: string | undefined,
): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const context = operatorContext(flags, "local_operator_recovery");
  const password = readPassword(stdin, "new password");
  const passwords = createPasswordCredentialService(services.pool);
  const policy = createPasswordPolicy();
  await policy.validate(password);
  const verifier = await passwords.hashPassword(password);
  await services.pool.withTransaction(async (db) => {
    await passwords.setPassword(user.id, verifier, db);
    await services.sessions.revokeAllForUser(user.id, context.reason, db);
    await recordOperatorEvent(db, context, "PASSWORD_RESET", user.id);
  });
  return ok({ "password reset": user.id, "sessions revoked": "all" }, flags.json === true);
}

async function setUserStatus(
  services: Services,
  flags: FlagMap,
  disable: boolean,
): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const context = operatorContext(flags, disable ? "local_user_disable" : "local_user_enable");
  await services.pool.withTransaction(async (db) => {
    if (disable) await services.users.disableUser(user.id, db);
    else await services.users.enableUser(user.id, db);
    await services.sessions.revokeAllForUser(user.id, context.reason, db);
    await recordOperatorEvent(db, context, disable ? "USER_DISABLED" : "USER_ENABLED", user.id);
  });
  return ok(disable ? { disabled: user.id } : { enabled: user.id }, flags.json === true);
}

async function disableMfa(services: Services, flags: FlagMap): Promise<UserAdminResult> {
  const user = await lookupUser(services, flags);
  const context = operatorContext(flags, "local_mfa_reset");
  // Disabling does not need the TOTP encryption key.
  const totp = createTotpService(services.pool, { throttle: createThrottleService(services.pool) });
  await services.pool.withTransaction(async (db) => {
    await totp.disableTotp(user.id, context.actorId, db);
    await services.sessions.revokeAllForUser(user.id, context.reason, db);
    await recordOperatorEvent(db, context, "MFA_RESET_BY_OPERATOR", user.id);
  });
  return ok({ "mfa disabled": user.id, "sessions revoked": "all" }, flags.json === true);
}

function parseFlags(args: readonly string[], positionals: number): FlagMap {
  const flags: FlagMap = { positionals: [] };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) break;
    if (arg === "--json") flags.json = true;
    else if (arg === "--rotate") flags.rotate = true;
    else if (arg === "--yes") flags.yes = true;
    else if (arg.startsWith("--") && VALUE_FLAGS.includes(arg.slice(2) as ValueFlag)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new Error(`missing value for ${arg}`);
      flags[arg.slice(2) as ValueFlag] = value;
      i += 1;
    } else if (!arg.startsWith("-") && flags.positionals.length < positionals) {
      flags.positionals.push(arg);
    } else throw new Error(`unexpected argument "${arg}"`);
  }
  return flags;
}

function readPassword(stdin: string | undefined, prompt: string): string {
  if (stdin === undefined && process.stdin.isTTY) {
    throw new AuthError(
      "AUTH_VALIDATION",
      "supply the password on stdin from a secure non-tty source",
    );
  }
  const raw = stdin !== undefined ? stdin : readFileSync(0, "utf8");
  const password = raw.replace(/\r?\n$/, "");
  if (password.length === 0) {
    throw new Error(`${prompt} was not provided on stdin`);
  }
  return password;
}

function ok(payload: Record<string, unknown>, json: boolean): UserAdminResult {
  if (json) {
    return {
      exitCode: 0,
      stdout: `${JSON.stringify({ ok: true, ...payload }, null, 2)}\n`,
      stderr: "",
    };
  }
  const lines = Object.entries(payload).map(
    ([key, value]) =>
      `${key}: ${typeof value === "object" ? JSON.stringify(value, null, 2) : String(value)}`,
  );
  return { exitCode: 0, stdout: `${["ok", ...lines].join("\n")}\n`, stderr: "" };
}

function usage(): UserAdminResult {
  return {
    exitCode: 2,
    stdout: "",
    stderr: [
      "usage: cms user <subcommand> [flags]",
      "",
      "Host-local operator commands. Use --json for automation.",
      "  user list [--search <text>] [--limit <n>] [--offset <n>]",
      "  user show <id>",
      "  user create --email <e> --name <n> --role <role>    password on stdin",
      "  user create-owner --email <e> --name <n>           first OWNER, password on stdin",
      "  user update <id> [--name <n>] [--email <e>]",
      "  user disable|enable <id>",
      "  user archive|delete <id> [--yes]",
      "  user role list <id>",
      "  user role grant|revoke <id> <role>",
      "  user password reset <id>                         password on stdin",
      "  user mfa reset <id>",
      "  user identity show|link <id>",
      "  user identity unlink <id> [--issuer <iss>] [--yes]",
      "  Aliases: reset-password, disable-mfa, and --email lookup for recovery.",
      "  Mutations accept --reason <short non-secret code>.",
      "",
    ].join("\n"),
  };
}

function sessionUsage(): UserAdminResult {
  return {
    exitCode: 2,
    stdout: "",
    stderr: "usage: cms session revoke-all <id> (or --email <e>) [--config <p>] [--json]\n",
  };
}

function tokenUsage(): UserAdminResult {
  return {
    exitCode: 2,
    stdout: "",
    stderr: [
      "usage: cms token <subcommand> [flags]",
      "",
      "Local operator recovery (Auth spec §62; every action is audited):",
      "  token issue --name <agent> --preset <name> [--purpose <t>] [--ttl-hours <1..8760>]",
      "              [--site <key>] [--environment <env>] [--description <t>] [--config <p>] [--json]",
      "      first issuance of an agent service token without the Admin; presets:",
      "      site_development, content_work, theme_work, integrations_work,",
      "      readonly_diagnostics; the raw secret prints exactly once",
      "  token bootstrap [--rotate] [--ttl-hours <1..8760>] [--config <p>] [--json]",
      "      provision the fixed cms-creator/1 access profile",
      "  token revoke --token-id <uuid> [--config <p>] [--json]",
      "      revoke an access token",
      "",
    ].join("\n"),
  };
}
