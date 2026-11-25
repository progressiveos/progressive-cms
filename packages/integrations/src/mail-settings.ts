// Admin-managed mail (SMTP) settings (PCMS-OPS-T130; Operations spec §31).
//
// Runtime-editable SMTP connection state (migration 1601): the operator
// configures/rotates credentials from the Admin instead of a redeploy. The
// password is the only secret VALUE the database ever holds — encrypted at
// rest with the injected secret box (AES-256-GCM, TOTP precedent); the key
// itself lives in the deployment secret channel, never in the database.
// This module is crypto-agnostic: it accepts a structural box, so the
// composition layer can inject @pcms/auth's secret-box without a package
// dependency.
import type { DbPool } from "@pcms/core";
import type { IntegrationSecretBox } from "./runtime-secrets.js";
import { type SmtpOptions, verifySmtpConnection } from "./smtp.js";

/**
 * Structural secret box for the managed SMTP password — the SAME deployment
 * key as the generic connector runtime secret store (1601+1602 share one
 * `integrations.runtimeSecretsEncryptionKeySecretRef`).
 */
export type MailSecretBox = IntegrationSecretBox;

export class MailSettingsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MailSettingsError";
    this.code = code;
  }
}

/** Admin-facing projection — never contains the password or its blob. */
export interface MailSettingsView {
  readonly enabled: boolean;
  readonly from: string | null;
  readonly host: string | null;
  readonly port: number | null;
  readonly mode: "smtps" | "starttls" | "plain" | null;
  readonly username: string | null;
  readonly has_password: boolean;
  readonly updated_at: Date;
  readonly updated_by: string;
}

interface MailSettingsDbRow extends Record<string, unknown> {
  enabled: boolean;
  from_address: string | null;
  host: string | null;
  port: number | null;
  mode: string | null;
  username: string | null;
  password_enc: Buffer | null;
  updated_at: Date;
  updated_by: string;
}

const SELECT_COLUMNS = `enabled, from_address, host, port, mode, username, password_enc, updated_at, updated_by`;

async function loadMailRow(pool: DbPool) {
  const result = await pool.query<MailSettingsDbRow & { row_version: string }>(
    `SELECT ${SELECT_COLUMNS}, xmin::text AS row_version FROM pcms_mail_settings WHERE id = 1`,
  );
  return result.rows[0];
}

function toView(row: MailSettingsDbRow): MailSettingsView {
  return {
    enabled: row.enabled,
    from: row.from_address,
    host: row.host,
    port: row.port,
    mode: parseMode(row.mode),
    username: row.username,
    has_password: row.password_enc !== null,
    updated_at: row.updated_at,
    updated_by: row.updated_by,
  };
}

function parseMode(value: string | null): "smtps" | "starttls" | "plain" | null {
  if (value === "smtps" || value === "starttls" || value === "plain") return value;
  return null;
}

/** Singleton row (sanitized); `null` when the migration has not run —
 * callers then fall back to deployment config (fail-safe). */
export async function loadMailSettings(pool: DbPool): Promise<MailSettingsView | null> {
  const result = await pool.query<MailSettingsDbRow>(
    `SELECT ${SELECT_COLUMNS} FROM pcms_mail_settings WHERE id = 1`,
  );
  const row = result.rows[0];
  return row === undefined ? null : toView(row);
}

export interface MailSettingsWrite {
  readonly enabled: boolean;
  readonly from: string;
  readonly host: string;
  readonly port: number;
  readonly mode: "smtps" | "starttls" | "plain";
  readonly username?: string;
  /** An absent password can only keep the secret for the same SMTP account. */
  readonly password?: { readonly set: string } | { readonly clear: true };
}

function assertPasswordAccount(row: MailSettingsDbRow, target: Omit<SmtpOptions, "password">) {
  if (row.password_enc === null) return;
  const mode = parseMode(row.mode) ?? "starttls";
  if (
    row.host?.toLowerCase() !== target.host.toLowerCase() ||
    (row.port ?? (mode === "smtps" ? 465 : 587)) !== target.port ||
    mode !== target.mode ||
    (row.username || undefined) !== target.username
  ) {
    throw new MailSettingsError(
      "MAIL_PASSWORD_REQUIRED",
      "Enter a new SMTP password or explicitly clear the stored password for the changed connection.",
    );
  }
}

function decryptPassword(row: MailSettingsDbRow, box: MailSecretBox | undefined) {
  if (row.password_enc === null) return undefined;
  try {
    if (box !== undefined) return box.decrypt(row.password_enc);
  } catch {
    // The provider and the caller must not see decryption error details.
  }
  throw new MailSettingsError(
    "MAIL_PASSWORD_UNAVAILABLE",
    "The stored SMTP password is unavailable.",
  );
}

export async function saveMailSettings(
  pool: DbPool,
  box: MailSecretBox | undefined,
  write: MailSettingsWrite,
  actor: string,
): Promise<MailSettingsView> {
  const current = await loadMailRow(pool);
  if (current === undefined) {
    throw new MailSettingsError(
      "MAIL_NOT_CONFIGURED",
      "mail settings are not configured (run migrations)",
    );
  }
  const target = {
    host: write.host,
    port: write.port,
    mode: write.mode,
    from: write.from,
    ...(write.username ? { username: write.username } : {}),
  };
  let passwordEnc: Buffer | null = current.password_enc;
  let password: string | undefined;
  if (write.password === undefined) {
    assertPasswordAccount(current, target);
    if (write.enabled) password = decryptPassword(current, box);
  } else {
    if ("clear" in write.password) {
      passwordEnc = null;
    } else {
      if (box === undefined) {
        throw new MailSettingsError(
          "MAIL_ENCRYPTION_NOT_CONFIGURED",
          "storing the SMTP password requires integrations.runtimeSecretsEncryptionKeySecretRef in the deployment config",
        );
      }
      password = write.password.set;
      passwordEnc = box.encrypt(password);
    }
  }
  if (write.enabled) {
    await verifySmtpConnection({ ...target, ...(password === undefined ? {} : { password }) });
  }
  // The verified password and destination must describe the same row on commit.
  const result = await pool.query<MailSettingsDbRow>(
    `UPDATE pcms_mail_settings SET
       enabled = $1, from_address = $2, host = $3, port = $4, mode = $5,
       username = $6, password_enc = $7, updated_at = now(), updated_by = $8
     WHERE id = 1 AND xmin::text = $9
     RETURNING ${SELECT_COLUMNS}`,
    [
      write.enabled,
      write.from,
      write.host,
      write.port,
      write.mode,
      target.username ?? null,
      passwordEnc,
      actor,
      current.row_version,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new MailSettingsError(
      "MAIL_SETTINGS_CONFLICT",
      "SMTP settings changed during verification. Reload the settings and try again.",
    );
  }
  return toView(row);
}

/**
 * Active SMTP options for sending/probing: the managed row when enabled and
 * complete (password decrypted at the last moment), otherwise `null` —
 * callers fall back to the deployment-config transport. Database failures
 * propagate; the composition layer decides the fallback.
 */
export async function loadActiveSmtpOptions(
  pool: DbPool,
  box: MailSecretBox | undefined,
): Promise<SmtpOptions | null> {
  const result = await pool.query<MailSettingsDbRow>(
    `SELECT ${SELECT_COLUMNS} FROM pcms_mail_settings WHERE id = 1`,
  );
  const row = result.rows[0];
  if (row === undefined || !row.enabled || row.host === null || row.from_address === null) {
    return null;
  }
  const password =
    box !== undefined && row.password_enc !== null ? box.decrypt(row.password_enc) : undefined;
  const mode = parseMode(row.mode) ?? "starttls";
  return {
    host: row.host,
    port: row.port ?? (mode === "smtps" ? 465 : 587),
    mode,
    ...(row.username === null ? {} : { username: row.username }),
    ...(password === undefined ? {} : { password }),
    from: row.from_address,
  };
}

/**
 * The draft may be probed before it is active. A stored password stays
 * bound to the connection and account it was saved for.
 */
export async function buildSmtpOptionsForProbe(
  pool: DbPool,
  box: MailSecretBox | undefined,
  override: Partial<Omit<SmtpOptions, "from" | "connectTimeoutMs" | "password">> & {
    readonly host: string;
    readonly password?: string | null;
  },
): Promise<SmtpOptions> {
  const current = await loadMailRow(pool);
  const mode = override.mode ?? parseMode(current?.mode ?? null) ?? "starttls";
  const username = override.username ?? current?.username;
  const target = {
    host: override.host,
    port: override.port ?? current?.port ?? (mode === "smtps" ? 465 : 587),
    mode,
    ...(username ? { username } : {}),
    from: current?.from_address ?? "probe@invalid",
  };
  let password = override.password ?? undefined;
  if (override.password === undefined && current !== undefined) {
    assertPasswordAccount(current, target);
    password = decryptPassword(current, box);
  }
  return { ...target, ...(password === undefined ? {} : { password }) };
}
