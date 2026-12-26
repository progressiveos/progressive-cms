// Admin Integrations workspace (PCMS-INT-T017; Integrations spec §39).
// Reliability is a first-class surface: connections, bindings, deliveries
// with full attempt history, failures/dead-letter and inbound events —
// nothing is hidden in logs. The SPA is a thin client of /api/v1; the
// server remains the authorization authority (Admin spec §56).
import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from "../../api/client.js";
import { useAuth } from "../../auth/AuthContext.js";
import { Dialog } from "../../design/dialog.js";
import { useToast } from "../../design/toast.js";
import { Tooltip } from "../../design/tooltip.js";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Field,
  Icon,
  Input,
  Select,
  Spinner,
  Switch,
  Tabs,
} from "../../design/ui.js";
import { errorText, t } from "../../i18n/index.js";

interface ConnectorSummary {
  readonly connector_type: string;
  readonly title: string;
  readonly description: string;
  readonly config_schema: Record<string, unknown>;
  readonly testable: boolean;
  readonly actions: readonly { readonly actionType: string }[];
  readonly secrets: readonly { readonly name: string; readonly description: string }[];
}
interface InstanceWire {
  readonly id: string;
  readonly connector_type: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly config: Record<string, unknown>;
  readonly secret_refs: Record<string, string>;
  /** Admin-managed runtime secret KEY names (values are write-only). */
  readonly runtime_secrets: readonly string[];
}
interface BindingWire {
  readonly id: string;
  readonly event_type: string;
  readonly enabled: boolean;
  readonly actions: readonly BindingActionWire[];
  readonly conditions: readonly BindingConditionWire[];
}
interface BindingActionWire {
  readonly instance_id: string;
  readonly action_type: string;
  readonly payload_mapping: Record<string, unknown>;
}
interface BindingConditionWire {
  readonly field: string;
  readonly op: string;
  readonly value?: unknown;
}
interface DeliveryCheck {
  readonly instanceId?: string;
  readonly bindingId?: string;
  readonly since: number;
}
interface DeliveryWire {
  readonly id: string;
  readonly outbox_event_id: string;
  readonly binding_id: string;
  readonly event_type: string;
  readonly action_type: string;
  readonly instance_id: string;
  readonly status: string;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly created_at: string;
  readonly external_id?: string | null;
  readonly last_error_code?: string | null;
}
interface AttemptWire {
  readonly attempt_no: number;
  readonly result: string;
  readonly started_at: string;
  readonly provider_error_code?: string;
  readonly error_summary?: string;
}
interface InboundWire {
  readonly id: string;
  readonly source_type: string;
  readonly event_type: string | null;
  readonly status: string;
  readonly received_at: string;
  readonly error_code: string | null;
}

/** Human reliability-state labels (owner rule: no raw enums in the UI). */
const STATUS_LABEL_KEYS: Record<string, string> = {
  SUCCEEDED: "integrations.delivery_status_succeeded",
  PENDING: "integrations.delivery_status_pending",
  PROCESSING: "integrations.delivery_status_processing",
  FAILED_RETRYABLE: "integrations.delivery_status_failed_retryable",
  FAILED_PERMANENT: "integrations.delivery_status_failed_permanent",
  CANCELLED: "integrations.delivery_status_cancelled",
  RECEIVED: "integrations.inbound_status_received",
  PROCESSED: "integrations.inbound_status_processed",
  FAILED: "integrations.inbound_status_failed",
};

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  SUCCEEDED: "success",
  PENDING: "neutral",
  PROCESSING: "warning",
  FAILED_RETRYABLE: "warning",
  FAILED_PERMANENT: "danger",
  CANCELLED: "neutral",
  RECEIVED: "warning",
  PROCESSED: "success",
  FAILED: "danger",
};

const HQ_REJECTED_FIELDS = new Set([
  "schema_version",
  "event_type",
  "occurred_at",
  "data",
  "data.organization_name",
  "data.person_name",
  "data.email",
  "data.phone",
  "data.initial_message",
  "data.detected_need",
  "data.acquisition_source",
  "data.source_reference",
  "data.attribution",
]);

function hqRejectedField(attempt: AttemptWire): string | null {
  if (attempt.provider_error_code !== "HQ_HTTP_422") return null;
  const field = /^HQ rejected field (\S+)$/u.exec(attempt.error_summary ?? "")?.[1];
  return field !== undefined && HQ_REJECTED_FIELDS.has(field) ? field : null;
}

function StatusBadge(props: { readonly status: string }) {
  const key = STATUS_LABEL_KEYS[props.status];
  return (
    <Badge tone={STATUS_TONE[props.status] ?? "neutral"}>
      {key === undefined ? props.status : t(key)}
    </Badge>
  );
}

/** Admin-managed SMTP credentials (PCMS-OPS-T130): the operator-facing card.
 * The password is write-only — the GET contract never echoes it back; the
 * server verifies the connection before an enable is persisted. */
interface MailSettingsWire {
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly from: string | null;
  readonly host: string | null;
  readonly port: number | null;
  readonly mode: "smtps" | "starttls" | "plain" | null;
  readonly username: string | null;
  readonly password_set: boolean;
  readonly encryption_ready: boolean;
  readonly updated_at: string | null;
  readonly updated_by: string | null;
}

/** TLS mode → conventional default port (owner rule): switching the mode
 * updates the port automatically UNTIL the operator edits the port manually
 * (autoPort flips off on the first manual keystroke; UI state only). */
const MODE_DEFAULT_PORT: Readonly<Record<string, string>> = {
  starttls: "587",
  smtps: "465",
  plain: "25",
};

const MODE_HINT_KEYS: Readonly<Record<string, string>> = {
  starttls: "integrations.mode_starttls_hint",
  smtps: "integrations.mode_smtps_hint",
  plain: "integrations.mode_plain_hint",
};

interface MailTestWire {
  readonly verified?: { readonly authenticated: boolean };
}

function MailSettingsCard() {
  const auth = useAuth();
  const toast = useToast();
  const [state, setState] = useState<MailSettingsWire | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [from, setFrom] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [mode, setMode] = useState<"smtps" | "starttls" | "plain">("starttls");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testOk, setTestOk] = useState<boolean | null>(null);
  const [testAuth, setTestAuth] = useState<boolean | null>(null);
  const [autoPort, setAutoPort] = useState(true);

  const load = useCallback(() => {
    apiGet<MailSettingsWire>("/mail/settings")
      .then((wire) => {
        setState(wire);
        setEnabled(wire.enabled);
        setFrom(wire.from ?? "");
        setHost(wire.host ?? "");
        if (wire.port === null) {
          setPort(MODE_DEFAULT_PORT[wire.mode ?? "starttls"] ?? "");
          setAutoPort(true);
        } else {
          setPort(String(wire.port));
          setAutoPort(
            wire.mode !== null && wire.port === Number(MODE_DEFAULT_PORT[wire.mode] ?? NaN),
          );
        }
        if (wire.mode !== null) setMode(wire.mode);
        setUsername(wire.username ?? "");
      })
      .catch((cause: Error) => setLoadError(cause.message));
  }, []);
  useEffect(load, [load]);

  const canEdit = auth.can("integrations.configure");
  const canTest = auth.can("integrations.test");

  const changeMode = (next: "smtps" | "starttls" | "plain") => {
    setMode(next);
    if (autoPort) setPort(MODE_DEFAULT_PORT[next] ?? "");
  };
  const changePort = (value: string) => {
    setPort(value);
    setAutoPort(false);
  };

  const validate = (saving = true): readonly string[] => {
    const problems: string[] = [];
    if (saving && !from.includes("@")) problems.push(t("mail_settings_err_from"));
    if (host.trim() === "") problems.push(t("mail_settings_err_host"));
    if (port !== "" && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
      problems.push(t("mail_settings_err_port"));
    }
    return problems;
  };

  const humanSaveError = (cause: ApiError): string => {
    if (cause.code === "MAIL_ENCRYPTION_NOT_CONFIGURED") {
      return t("integrations.secret_store_missing");
    }
    if (cause.code === "API_REQUEST_INVALID") return t("mail_settings_err_fields");
    if (cause.code === "MAIL_PASSWORD_REQUIRED") return t("mail_settings_password_required");
    if (cause.code === "MAIL_AUTH_REJECTED") return t("mail_settings_auth_rejected");
    if (cause.code === "MAIL_VERIFY_FAILED") {
      return `${t("mail_settings_err_verify")}: ${cause.message}`;
    }
    return errorText(cause.code) ?? cause.message;
  };

  const passwordInput = clearPassword ? { password: null } : password === "" ? {} : { password };

  const save = () => {
    const problems = validate();
    if (problems.length > 0) {
      setError(problems.join(" "));
      return;
    }
    setBusy(true);
    setError(null);
    apiPut<MailSettingsWire>("/mail/settings", {
      enabled,
      from: from.trim(),
      host: host.trim(),
      ...(port === "" ? {} : { port: Number(port) }),
      mode,
      ...(username === "" ? {} : { username }),
      ...passwordInput,
    })
      .then((wire) => {
        setState(wire);
        setPassword("");
        setClearPassword(false);
        setBusy(false);
        toast(t("mail_settings_saved"), wire.enabled ? "success" : "info");
      })
      .catch((cause: unknown) => {
        setBusy(false);
        setError(cause instanceof ApiError ? humanSaveError(cause) : (cause as Error).message);
      });
  };

  const runTest = () => {
    setTestOk(null);
    setTestAuth(null);
    const problems = validate(false);
    if (problems.length > 0) {
      setError(problems.join(" "));
      return;
    }
    setError(null);
    setBusy(true);
    void apiPost<MailTestWire>("/mail/test", {
      host: host.trim(),
      ...(port === "" ? {} : { port: Number(port) }),
      mode,
      username,
      ...passwordInput,
    })
      .then((result) => {
        setTestOk(true);
        setTestAuth(result.verified?.authenticated ?? null);
      })
      .catch((cause: unknown) => {
        setTestOk(false);
        setError(cause instanceof ApiError ? humanSaveError(cause) : (cause as Error).message);
      })
      .finally(() => setBusy(false));
  };

  if (loadError !== null) return <ErrorPanel message={loadError} />;
  if (state === null) return <Spinner />;

  return (
    <Card title={t("mail_settings_title")}>
      <p className="pcms-field__hint">{t("mail_settings_description")}</p>
      {state.enabled ? (
        <p>
          <Badge tone="success">{t("mail_settings_state_on")}</Badge>
        </p>
      ) : null}
      <div className="pcms-form-grid pcms-form-grid--single">
        <Switch
          checked={enabled}
          onChange={setEnabled}
          label={t("mail_settings_enabled")}
          disabled={!canEdit}
        />
        <Field label={t("mail_settings_from")} required>
          <Input
            value={from}
            maxLength={320}
            placeholder="cms@example.com"
            disabled={!canEdit}
            onChange={(event) => setFrom(event.target.value)}
          />
        </Field>
        <div className="pcms-form-grid">
          <Field label={t("mail_settings_host")} required>
            <Input
              value={host}
              maxLength={253}
              placeholder="smtp.example.com"
              disabled={!canEdit}
              onChange={(event) => setHost(event.target.value)}
            />
          </Field>
          <Field label={t("mail_settings_port")} hint={t("mail_settings_port_auto_hint")}>
            <Input
              value={port}
              inputMode="numeric"
              placeholder={MODE_DEFAULT_PORT[mode] ?? ""}
              disabled={!canEdit}
              onChange={(event) => changePort(event.target.value)}
            />
          </Field>
          <Field
            label={t("mail_settings_mode")}
            hint={t(MODE_HINT_KEYS[mode] ?? "integrations.mode_starttls_hint")}
          >
            <Select
              value={mode}
              disabled={!canEdit}
              onChange={(event) => changeMode(event.target.value as "smtps" | "starttls" | "plain")}
            >
              <option value="starttls">{t("integrations.mode_starttls")}</option>
              <option value="smtps">{t("integrations.mode_smtps")}</option>
              <option value="plain">{t("integrations.mode_plain")}</option>
            </Select>
          </Field>
        </div>
        <div className="pcms-form-grid">
          <Field label={t("mail_settings_username")}>
            <Input
              value={username}
              maxLength={320}
              autoComplete="off"
              disabled={!canEdit}
              onChange={(event) => setUsername(event.target.value)}
            />
          </Field>
          <Field
            label={t("mail_settings_password")}
            hint={
              state.password_set
                ? t("mail_settings_password_stored")
                : state.encryption_ready
                  ? t("mail_settings_password_hint")
                  : t("integrations.secret_store_missing")
            }
          >
            <Input
              type="password"
              value={password}
              maxLength={1024}
              autoComplete="new-password"
              placeholder={state.password_set ? "••••••••" : ""}
              disabled={!canEdit || !state.encryption_ready || clearPassword}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
        </div>
        {canEdit && state.password_set ? (
          <Switch
            checked={clearPassword}
            onChange={(checked) => {
              setClearPassword(checked);
              if (checked) setPassword("");
            }}
            label={t("mail_settings_clear_password")}
          />
        ) : null}
      </div>
      <div className="pcms-actions-row">
        {canEdit ? (
          <Button variant="primary" disabled={busy} onClick={save}>
            {busy ? t("saving") : t("mail_settings_save")}
          </Button>
        ) : null}
        {canTest ? (
          <Button variant="ghost" disabled={busy} onClick={runTest}>
            <Icon name="preview" /> {t("mail_settings_test")}
          </Button>
        ) : null}
        {testOk !== null ? (
          <Badge tone={testOk ? (testAuth === false ? "warning" : "success") : "danger"}>
            {testOk
              ? testAuth === false
                ? t("mail_settings_test_no_auth")
                : t("mail_settings_test_ok")
              : t("mail_settings_test_failed")}
          </Badge>
        ) : null}
      </div>
      {error !== null ? (
        <div className="pcms-field__error" role="alert">
          {error}
        </div>
      ) : null}
      <p className="pcms-field__hint">
        {state.updated_at === null
          ? ""
          : `${t("mail_settings_updated")}: ${new Date(state.updated_at).toLocaleString()} · ${state.updated_by}`}
      </p>
    </Card>
  );
}

/** Per-instance runtime secret editor (PCMS-OPS-T131): write-only inputs for
 * the connector's declared requirements; stored keys are visible, values are
 * never rendered back. Gated by integrations.secrets.manage. */
function InstanceSecretsRow(props: {
  readonly instance: InstanceWire;
  readonly requirements: readonly { readonly name: string; readonly description: string }[];
  readonly canManage: boolean;
  readonly onChanged: () => void;
}) {
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const requirements = props.requirements.filter(
    (requirement, index, all) =>
      all.findIndex((candidate) => candidate.name === requirement.name) === index,
  );
  if (requirements.length === 0) return null;
  const save = (key: string) => {
    const value = values[key];
    if (value === undefined || value === "") return;
    setBusy(true);
    apiPut<InstanceWire>(`/integrations/instances/${props.instance.id}/secrets/${key}`, {
      value,
    })
      .then(() => {
        setValues((current) => ({ ...current, [key]: "" }));
        setBusy(false);
        toast(t("instance_secret_saved"), "success");
        props.onChanged();
      })
      .catch((cause: Error) => {
        setBusy(false);
        toast(errorText(cause.message) ?? cause.message, "error");
      });
  };
  const clear = (key: string) => {
    setBusy(true);
    apiDelete(`/integrations/instances/${props.instance.id}/secrets/${key}`)
      .then(() => {
        setBusy(false);
        toast(t("instance_secret_cleared"), "info");
        props.onChanged();
      })
      .catch((cause: Error) => {
        setBusy(false);
        toast(cause.message, "error");
      });
  };
  return (
    <div className="pcms-instance-secrets">
      <span className="pcms-field__hint">{t("instance_secrets_title")}</span>
      {requirements.map((requirement) => {
        const stored = props.instance.runtime_secrets.includes(requirement.name);
        return (
          <span
            key={requirement.name}
            className="pcms-row"
            data-testid={`secret-${requirement.name}`}
          >
            <code>{requirement.name}</code>
            {stored ? <Badge tone="success">{t("instance_secret_stored")}</Badge> : null}
            {props.canManage ? (
              <>
                <Input
                  type="password"
                  autoComplete="new-password"
                  aria-label={`${t("instance_secret_value")} ${requirement.name}`}
                  placeholder={stored ? "••••••••" : ""}
                  value={values[requirement.name] ?? ""}
                  maxLength={4096}
                  onChange={(event) =>
                    setValues((current) => ({ ...current, [requirement.name]: event.target.value }))
                  }
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || (values[requirement.name] ?? "") === ""}
                  onClick={() => save(requirement.name)}
                >
                  {t("instance_secret_set")}
                </Button>
                {stored ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => clear(requirement.name)}
                  >
                    {t("instance_secret_clear")}
                  </Button>
                ) : null}
              </>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

function connectorTitle(connectors: readonly ConnectorSummary[], connectorType: string): string {
  return (
    connectors.find((connector) => connector.connector_type === connectorType)?.title ??
    connectorType
  );
}

/** One typed config field generated from the connector's declared JSON
 * schema (no per-connector hardcoding): string/enum/number/boolean inputs;
 * object/array values are edited as JSON. */
function ConfigField(props: {
  readonly connectorType: string;
  readonly name: string;
  readonly schema: Record<string, unknown>;
  readonly required: boolean;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const type =
    typeof props.schema["type"] === "string" ? (props.schema["type"] as string) : "string";
  const enumerated = Array.isArray(props.schema["enum"])
    ? (props.schema["enum"] as readonly string[])
    : null;
  const labelKey = fieldLabelKey(props.connectorType, props.name);
  const label = labelKey === null ? props.name : t(labelKey);
  const localizedHint = labelKey === null ? null : t(`${labelKey}_hint`);
  const hint = [
    localizedHint ??
      (typeof props.schema["description"] === "string"
        ? (props.schema["description"] as string)
        : ""),
    props.schema["format"] === "uri" && localizedHint === null ? "https://…" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Field label={label} {...(hint === "" ? {} : { hint })} required={props.required}>
      {enumerated !== null ? (
        <Select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
          <option value=""></option>
          {enumerated.map((option) => (
            <option key={option} value={option}>
              {option === "" ? "—" : option}
            </option>
          ))}
        </Select>
      ) : type === "boolean" ? (
        <Select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
          <option value=""></option>
          <option value="true">{t("integrations.field_on")}</option>
          <option value="false">{t("integrations.field_off")}</option>
        </Select>
      ) : type === "integer" || type === "number" ? (
        <Input
          inputMode="numeric"
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
        />
      ) : type === "object" || type === "array" ? (
        <Input
          value={props.value}
          placeholder="{ … }"
          onChange={(event) => props.onChange(event.target.value)}
        />
      ) : (
        <Input
          value={props.value}
          maxLength={
            typeof props.schema["maxLength"] === "number"
              ? (props.schema["maxLength"] as number)
              : undefined
          }
          placeholder={props.schema["format"] === "uri" ? "https://" : ""}
          onChange={(event) => props.onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

function parseConfigValue(schema: Record<string, unknown>, raw: string): unknown {
  const type = typeof schema["type"] === "string" ? (schema["type"] as string) : "string";
  if (raw === "") return undefined;
  if (type === "integer" || type === "number") return Number(raw);
  if (type === "boolean") return raw === "true";
  if (type === "object" || type === "array") return JSON.parse(raw);
  return raw;
}

/**
 * Human labels/hints per connector field (owner UX fix): the schema keys are
 * machine identifiers — operators get localized questions-and-answers about
 * what a field is, why it exists and where the value comes from. Unknown
 * fields fall back to the raw key + schema description.
 */
const FIELD_LABEL_KEYS: ReadonlyMap<string, string> = new Map([
  ["progressive-hq.base_url", "integrations.f.hq.base_url"],
  ["progressive-hq.slug", "integrations.f.hq.slug"],
  ["progressive-hq.source_site", "integrations.f.hq.source_site"],
  ["progressive-hq.timeout_ms", "integrations.f.hq.timeout_ms"],
  ["progressive-hq.signing_secret", "integrations.f.hq.signing_secret"],
  ["progressive-hq.send_attribution", "integrations.f.hq.send_attribution"],
  ["email.from", "integrations.f.email.from"],
  ["email.reply_to", "integrations.f.email.reply_to"],
  ["email.transport", "integrations.f.email.transport"],
  ["telegram.default_chat_id", "integrations.f.tg.chat"],
  ["telegram.disable_web_page_preview", "integrations.f.tg.preview"],
  ["telegram.bot_token", "integrations.f.tg.token"],
  ["nextcloud-talk.base_url", "integrations.f.talk.base_url"],
  ["nextcloud-talk.room_token", "integrations.f.talk.room"],
  ["webhook-http.url", "integrations.f.wh.url"],
  ["webhook-http.method", "integrations.f.wh.method"],
  ["webhook-http.timeout_ms", "integrations.f.wh.timeout"],
  ["bitrix24.portal_url", "integrations.f.b24.portal"],
  ["bitrix24.user_id", "integrations.f.b24.user"],
  ["bitrix24.timeout_ms", "integrations.f.b24.timeout"],
  ["bitrix24.webhook_code", "integrations.f.b24.code"],
  ["amocrm.domain", "integrations.f.amo.domain"],
  ["amocrm.pipeline_id", "integrations.f.amo.pipeline"],
  ["amocrm.presentation_field_id", "integrations.f.amo.presentation"],
  ["amocrm.timeout_ms", "integrations.f.amo.timeout"],
  ["amocrm.access_token", "integrations.f.amo.token"],
]);

/** Localized connector descriptions (fallback: the definition's English text). */
const CONNECTOR_DESC_KEYS: ReadonlyMap<string, string> = new Map([
  ["progressive-hq", "integrations.desc.progressive-hq"],
  ["email", "integrations.desc.email"],
  ["telegram", "integrations.desc.telegram"],
  ["nextcloud-talk", "integrations.desc.nextcloud-talk"],
  ["webhook-http", "integrations.desc.webhook-http"],
  ["bitrix24", "integrations.desc.bitrix24"],
  ["amocrm", "integrations.desc.amocrm"],
]);

function fieldLabelKey(connectorType: string, field: string): string | null {
  const direct = FIELD_LABEL_KEYS.get(`${connectorType}.${field}`);
  return direct ?? null;
}

/** Typed connection editor (owner rule: the Admin owner creates normal
 * connections through the UI — never through REST/MCP). Fields are
 * generated from the connector registry's declared schema; secrets are
 * write-only inputs stored via the runtime secret store. */
function CreateConnectionDialog(props: {
  readonly connectors: readonly ConnectorSummary[];
  readonly onClose: () => void;
  readonly onCreated: (instance: InstanceWire, test: ConnectionTest | null) => void;
}) {
  const auth = useAuth();
  const toast = useToast();
  const [connectorType, setConnectorType] = useState(props.connectors[0]?.connector_type ?? "");
  const [name, setName] = useState("");
  const [config, setConfig] = useState<Record<string, string>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connector = props.connectors.find((item) => item.connector_type === connectorType);
  const schema = (connector?.config_schema ?? {}) as Record<string, unknown>;
  const properties = (schema["properties"] ?? {}) as Record<string, Record<string, unknown>>;
  const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];

  const buildConfig = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(config)) {
      if (raw === "") continue;
      const propertySchema = properties[key];
      if (propertySchema === undefined) {
        out[key] = raw;
        continue;
      }
      const type =
        typeof propertySchema["type"] === "string" ? (propertySchema["type"] as string) : "string";
      if (type === "integer" || type === "number") out[key] = Number(raw);
      else if (type === "boolean") out[key] = raw === "true";
      else if (type === "object" || type === "array") out[key] = JSON.parse(raw);
      else out[key] = raw;
    }
    return out;
  };

  const submit = () => {
    if (connector === undefined || name.trim() === "") return;
    try {
      setBusy(true);
      setError(null);
      void (async () => {
        const created = await apiPost<InstanceWire>("/integrations/instances", {
          connector_type: connector.connector_type,
          name: name.trim(),
          enabled: true,
          config: buildConfig(),
        });
        for (const requirement of connector.secrets) {
          const value = secrets[requirement.name];
          if (value === undefined || value === "") continue;
          await apiPut(`/integrations/instances/${created.id}/secrets/${requirement.name}`, {
            value,
          });
        }
        const test =
          connector.testable && auth.can("integrations.test")
            ? await testConnection(created.id)
            : null;
        toast(t("integrations.connection_created"), "success");
        props.onCreated(created, test);
        props.onClose();
      })().catch((cause: unknown) => {
        setBusy(false);
        if (cause instanceof ApiError) {
          setError(
            cause.code === "INTEGRATION_RUNTIME_SECRETS_NOT_CONFIGURED" ||
              cause.code === "MAIL_ENCRYPTION_NOT_CONFIGURED"
              ? t("integrations.secret_store_missing")
              : (errorText(cause.code) ?? cause.message),
          );
        } else if (cause instanceof SyntaxError) {
          setError(t("integrations.connection_config_json_invalid"));
        } else {
          setError((cause as Error).message);
        }
      });
    } catch (cause) {
      setBusy(false);
      setError(
        cause instanceof SyntaxError
          ? t("integrations.connection_config_json_invalid")
          : (cause as Error).message,
      );
    }
  };

  return (
    <Dialog open onClose={props.onClose} title={t("integrations.create_connection_title")} wide>
      <Field label={t("integrations.connection_type_label")} required>
        <Select value={connectorType} onChange={(event) => setConnectorType(event.target.value)}>
          {props.connectors.map((item) => (
            <option key={item.connector_type} value={item.connector_type}>
              {item.title}
            </option>
          ))}
        </Select>
      </Field>
      {connector !== undefined ? (
        <p className="pcms-field__hint">
          {CONNECTOR_DESC_KEYS.has(connector.connector_type)
            ? t(CONNECTOR_DESC_KEYS.get(connector.connector_type) ?? "")
            : connector.description}
        </p>
      ) : null}
      <Field label={t("integrations.connection_name_label")} required>
        <Input
          value={name}
          maxLength={120}
          placeholder={connector?.title}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      {Object.entries(properties).length > 0 ? (
        <h4>{t("integrations.connection_config_title")}</h4>
      ) : null}
      {Object.entries(properties).map(([key, propertySchema]) => (
        <ConfigField
          key={key}
          connectorType={connectorType}
          name={key}
          schema={propertySchema}
          required={required.includes(key)}
          value={config[key] ?? ""}
          onChange={(value) => setConfig((current) => ({ ...current, [key]: value }))}
        />
      ))}
      {connector !== undefined && connector.secrets.length > 0 ? (
        <>
          <h4>{t("integrations.connection_secrets_title")}</h4>
          {connector.secrets.map((requirement) => {
            const secretKey = fieldLabelKey(connector.connector_type, requirement.name);
            return (
              <Field
                key={requirement.name}
                label={secretKey === null ? requirement.name : t(secretKey)}
                hint={secretKey === null ? requirement.description : t(`${secretKey}_hint`)}
              >
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={secrets[requirement.name] ?? ""}
                  onChange={(event) =>
                    setSecrets((current) => ({
                      ...current,
                      [requirement.name]: event.target.value,
                    }))
                  }
                />
              </Field>
            );
          })}
        </>
      ) : null}
      {error !== null ? (
        <div className="pcms-field__error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="pcms-actions-row">
        <Button onClick={props.onClose}>{t("cancel")}</Button>
        <Button
          variant="primary"
          disabled={busy || connector === undefined || name.trim() === ""}
          onClick={submit}
        >
          {busy
            ? t("saving")
            : t(
                connector?.testable && auth.can("integrations.test")
                  ? "integrations.connection_save_test"
                  : "save",
              )}
        </Button>
      </div>
    </Dialog>
  );
}

interface ConnectionTest {
  readonly ok: boolean;
  readonly message: string;
}

async function testConnection(id: string): Promise<ConnectionTest> {
  const failure = t("integrations.connection_test_failed");
  try {
    const outcome = await apiPost<{ ok: boolean; message?: string; code?: string }>(
      `/integrations/instances/${id}/test`,
    );
    return {
      ok: outcome.ok,
      message: outcome.ok
        ? t("integrations.connection_test_ok")
        : [failure, outcome.message ?? outcome.code].filter(Boolean).join(" — "),
    };
  } catch (cause) {
    return { ok: false, message: `${failure} — ${(cause as Error).message}` };
  }
}

function ConnectionsTab(props: { readonly onManage: (instanceId: string) => void }) {
  const auth = useAuth();
  const [instances, setInstances] = useState<InstanceWire[] | null>(null);
  const [connectors, setConnectors] = useState<ConnectorSummary[] | null>(null);
  const [bindings, setBindings] = useState<BindingWire[] | null>(null);
  const [editInstance, setEditInstance] = useState<InstanceWire | null>(null);
  const [proposal, setProposal] = useState<InstanceWire | null>(null);
  const [setupInstance, setSetupInstance] = useState<InstanceWire | null>(null);
  const [check, setCheck] = useState<DeliveryCheck | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [tests, setTests] = useState<Record<string, ConnectionTest>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    void Promise.all([
      apiGet<{ items: InstanceWire[] }>("/integrations/instances"),
      apiGet<{ items: ConnectorSummary[] }>("/integrations/connectors"),
      apiGet<{ items: BindingWire[] }>("/integrations/bindings"),
    ])
      .then(([instancesPage, connectorsPage, bindingsPage]) => {
        setInstances(instancesPage.items);
        setConnectors(connectorsPage.items);
        setBindings(bindingsPage.items);
      })
      .catch((cause: Error) => setError(cause.message));
  }, []);
  useEffect(load, [load]);
  if (error !== null) return <ErrorPanel message={error} />;
  if (instances === null || connectors === null || bindings === null) return <Spinner />;
  const canProposeFor = (instance: InstanceWire) =>
    !bindings.some((binding) =>
      binding.actions.some((action) => action.instance_id === instance.id),
    ) &&
    availableActions(
      connectors.find((item) => item.connector_type === instance.connector_type),
      "LeadCreated",
      auth.can("leads.read"),
    ).length > 0;
  return (
    <div className="pcms-stack">
      {auth.can("integrations.configure") && connectors.length > 0 ? (
        <Card title={t("integrations.connect_section_title")}>
          <p className="pcms-field__hint pcms-connect-text">
            {t("integrations.connect_section_text")}
          </p>
          <Button
            className="pcms-connect-big"
            variant="primary"
            onClick={() => setCreateOpen(true)}
          >
            <Icon name="plus" /> {t("integrations.connect_button")}
          </Button>
          {setupInstance !== null && canProposeFor(setupInstance) ? (
            <div className="pcms-row">
              <span role="status">
                {t("integrations.delivery_next_step", { connection: setupInstance.name })}
              </span>
              <Button onClick={() => setProposal(setupInstance)}>
                {t("integrations.configure_delivery")}
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}
      {createOpen ? (
        <CreateConnectionDialog
          connectors={connectors}
          onClose={() => setCreateOpen(false)}
          onCreated={(created, result) => {
            if (result !== null) setTests((current) => ({ ...current, [created.id]: result }));
            setSetupInstance(created);
            load();
          }}
        />
      ) : null}
      {editInstance !== null ? (
        <EditConnectionDialog
          instance={editInstance}
          onClose={() => setEditInstance(null)}
          onSaved={() => {
            setTests(({ [editInstance.id]: _previous, ...current }) => current);
            load();
          }}
        />
      ) : null}
      {proposal !== null ? (
        <BindingDialog
          instances={[proposal]}
          connectors={connectors}
          proposal
          onClose={() => setProposal(null)}
          onSaved={load}
        />
      ) : null}
      {check !== null ? <DeliveryCheckDialog check={check} onClose={() => setCheck(null)} /> : null}
      {instances.length === 0 ? (
        <EmptyState
          title={t("integrations.instances_empty_title")}
          hint={t("integrations.instances_empty_hint")}
        />
      ) : (
        instances.map((instance) => {
          const connector = connectors.find(
            (item) => item.connector_type === instance.connector_type,
          );
          const rules = bindings.filter((binding) =>
            binding.actions.some((action) => action.instance_id === instance.id),
          );
          const activeRules = rules.filter((binding) => binding.enabled);
          const canCheck = activeRules.some((binding) => binding.event_type === "LeadCreated");
          const canPropose = canProposeFor(instance);
          const testResult = tests[instance.id];
          return (
            <Card key={instance.id} title={instance.name}>
              <div className="pcms-row" data-testid={`connection-${instance.name}`}>
                <Badge tone={instance.enabled ? "success" : "neutral"}>
                  {instance.enabled
                    ? t("integrations.state_enabled")
                    : t("integrations.state_disabled")}
                </Badge>
                <span>
                  {connectorTitle(connectors, instance.connector_type)}
                  <span className="pcms-picker-row__meta"> · {instance.connector_type}</span>
                </span>
                {Object.keys(instance.secret_refs).length > 0 ? (
                  <span>
                    {t("integrations.secret_refs")} {Object.keys(instance.secret_refs).join(", ")}{" "}
                    {t("integrations.secret_refs_note")}
                  </span>
                ) : (
                  <span>{t("integrations.no_secrets")}</span>
                )}
                {auth.can("integrations.configure") && (
                  <Tooltip content={t("integrations.edit_connection_hint")}>
                    <Button onClick={() => setEditInstance(instance)}>
                      <Icon name="edit" /> {t("integrations.edit_connection")}
                    </Button>
                  </Tooltip>
                )}
                {auth.can("integrations.test") && connector?.testable === true && (
                  <Button
                    disabled={testing !== null}
                    onClick={() => {
                      setTesting(instance.id);
                      void testConnection(instance.id)
                        .then((outcome) =>
                          setTests((current) => ({ ...current, [instance.id]: outcome })),
                        )
                        .finally(() => setTesting(null));
                    }}
                  >
                    {t("integrations.test_connection")}
                  </Button>
                )}
                {testResult !== undefined && (
                  <span role="status">
                    <Badge tone={testResult.ok ? "success" : "danger"}>{testResult.message}</Badge>
                  </span>
                )}
              </div>
              <div className="pcms-row">
                <Badge tone={instance.enabled && activeRules.length > 0 ? "success" : "neutral"}>
                  {t(
                    instance.enabled && activeRules.length > 0
                      ? "integrations.delivery_configured"
                      : "integrations.delivery_not_configured",
                  )}
                </Badge>
                <span>
                  {t("integrations.delivery_rule_count", {
                    active: instance.enabled ? activeRules.length : 0,
                    total: rules.length,
                  })}
                </span>
                {auth.can("integrations.configure") && (canPropose || rules.length > 0) ? (
                  <Button
                    onClick={() =>
                      canPropose ? setProposal(instance) : props.onManage(instance.id)
                    }
                  >
                    {t("integrations.configure_delivery")}
                  </Button>
                ) : null}
                {instance.enabled && canCheck && auth.can("integrations.deliveries.read") ? (
                  <Button onClick={() => setCheck({ instanceId: instance.id, since: Date.now() })}>
                    {t("integrations.check_delivery")}
                  </Button>
                ) : null}
              </div>
              {canPropose && auth.can("integrations.configure") ? (
                <p className="pcms-field__hint">{t("integrations.delivery_proposal")}</p>
              ) : null}
              <InstanceSecretsRow
                instance={instance}
                requirements={
                  connectors?.find(
                    (connector) => connector.connector_type === instance.connector_type,
                  )?.secrets ?? []
                }
                canManage={auth.can("integrations.secrets.manage")}
                onChanged={load}
              />
            </Card>
          );
        })
      )}
    </div>
  );
}

/** Edit an existing connection: name + non-secret config (prefilled);
 * secrets stay write-only — enter a value only to replace one. */
function EditConnectionDialog(props: {
  readonly instance: InstanceWire;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const toast = useToast();
  const [connectors, setConnectors] = useState<ConnectorSummary[]>([]);
  useEffect(() => {
    apiGet<{ items: ConnectorSummary[] }>("/integrations/connectors")
      .then((result) => setConnectors(result.items))
      .catch(() => undefined);
  }, []);
  const connector = connectors.find(
    (item) => item.connector_type === props.instance.connector_type,
  );
  const schema = (connector?.config_schema ?? {}) as Record<string, unknown>;
  const properties = (schema["properties"] ?? {}) as Record<string, Record<string, unknown>>;
  const [name, setName] = useState(props.instance.name);
  const [config, setConfig] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const [key, value] of Object.entries(props.instance.config ?? {})) {
      if (typeof value === "object" && value !== null)
        initial[key] = JSON.stringify(value, null, 2);
      else initial[key] = String(value);
    }
    return initial;
  });
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildConfig = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(config)) {
      if (raw === "") continue;
      const propertySchema = properties[key];
      if (propertySchema === undefined) {
        out[key] = raw;
        continue;
      }
      const type =
        typeof propertySchema["type"] === "string" ? (propertySchema["type"] as string) : "string";
      if (type === "integer" || type === "number") out[key] = Number(raw);
      else if (type === "boolean") out[key] = raw === "true";
      else if (type === "object" || type === "array") out[key] = JSON.parse(raw);
      else out[key] = raw;
    }
    return out;
  };

  const submit = () => {
    setBusy(true);
    setError(null);
    void (async () => {
      await apiPatch(`/integrations/instances/${props.instance.id}`, {
        name: name.trim(),
        enabled: props.instance.enabled,
        config: buildConfig(),
      });
      for (const requirement of connector?.secrets ?? []) {
        const value = secrets[requirement.name];
        if (value === undefined || value === "") continue;
        await apiPut(`/integrations/instances/${props.instance.id}/secrets/${requirement.name}`, {
          value,
        });
      }
      toast(t("integrations.connection_updated"), "success");
      props.onSaved();
      props.onClose();
    })().catch((cause: unknown) => {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : String(cause));
    });
  };

  return (
    <Dialog
      open
      onClose={props.onClose}
      title={`${t("integrations.edit_connection_title")} ${props.instance.name}`}
      wide
    >
      <Field label={t("integrations.connection_name_label")} required>
        <Input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
      </Field>
      {Object.entries(properties).length > 0 ? (
        <h4>{t("integrations.connection_config_title")}</h4>
      ) : null}
      {Object.entries(properties).map(([key, propertySchema]) => (
        <ConfigField
          key={key}
          connectorType={props.instance.connector_type}
          name={key}
          schema={propertySchema}
          required={(Array.isArray(schema["required"])
            ? (schema["required"] as string[])
            : []
          ).includes(key)}
          value={config[key] ?? ""}
          onChange={(value) => setConfig((current) => ({ ...current, [key]: value }))}
        />
      ))}
      {connector !== undefined && connector.secrets.length > 0 ? (
        <>
          <h4>{t("integrations.connection_secrets_title")}</h4>
          <p className="pcms-field__hint">{t("integrations.edit_secrets_hint")}</p>
          {connector.secrets.map((requirement) => {
            const secretKey = fieldLabelKey(connector.connector_type, requirement.name);
            return (
              <Field
                key={requirement.name}
                label={secretKey === null ? requirement.name : t(secretKey)}
                hint={
                  props.instance.runtime_secrets.includes(requirement.name)
                    ? t("integrations.secret_already_set")
                    : secretKey === null
                      ? requirement.description
                      : t(`${secretKey}_hint`)
                }
              >
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    props.instance.runtime_secrets.includes(requirement.name)
                      ? t("integrations.secret_replace_placeholder")
                      : ""
                  }
                  value={secrets[requirement.name] ?? ""}
                  onChange={(event) =>
                    setSecrets((current) => ({
                      ...current,
                      [requirement.name]: event.target.value,
                    }))
                  }
                />
              </Field>
            );
          })}
        </>
      ) : null}
      {error !== null ? (
        <div className="pcms-field__error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="pcms-toolbar" style={{ marginTop: 16 }}>
        <span className="pcms-toolbar__spacer" />
        <Button variant="ghost" onClick={props.onClose}>
          {t("cancel")}
        </Button>
        <Button variant="primary" disabled={busy} onClick={submit}>
          {t("integrations.save_connection")}
        </Button>
      </div>
    </Dialog>
  );
}

/** Human event labels (owner rule: working concepts, not event names). The
 * technical event_type stays as secondary metadata. */
const EVENT_LABEL_KEYS: Readonly<Record<string, string>> = {
  LeadCreated: "integrations.event_lead_created",
  FormSubmitted: "integrations.event_form_submitted",
  QuizCompleted: "integrations.event_quiz_completed",
  QuizStarted: "integrations.event_quiz_started",
  QuizAbandoned: "integrations.event_quiz_abandoned",
  LeadStatusChanged: "integrations.event_lead_status_changed",
  PaymentStatusChanged: "integrations.event_payment_status_changed",
};

export function humanEvent(eventType: string): string {
  const key = EVENT_LABEL_KEYS[eventType];
  return key === undefined ? eventType : t(key);
}

const NOTIFY_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  LeadCreated: "integrations.notify_lead_created",
  FormSubmitted: "integrations.notify_form_submitted",
  QuizCompleted: "integrations.notify_quiz_completed",
};

const ACTION_LABEL_KEYS: Readonly<Record<string, string>> = {
  intake_lead: "integrations.action_intake_lead",
  send_lead_notification: "integrations.action_send_lead_notification",
  notify: "integrations.action_notify",
  post_message: "integrations.action_chat_message",
};

function actionLabel(actionType: string, connectorType: string): string {
  const key =
    actionType === "send_message"
      ? connectorType === "email"
        ? "integrations.action_basic_email"
        : "integrations.action_chat_message"
      : ACTION_LABEL_KEYS[actionType];
  return key === undefined ? actionType : t(key);
}

function availableActions(
  connector: ConnectorSummary | undefined,
  eventType: string,
  canReadLeads: boolean,
): string[] {
  if (connector === undefined) return [];
  const simple = connector.actions
    .map((action) => action.actionType)
    .filter((actionType) => {
      switch (actionType) {
        case "send_lead_notification":
          return eventType === "LeadCreated" && canReadLeads;
        case "intake_lead":
          return eventType === "LeadCreated";
        case "send_message":
        case "post_message":
        case "notify":
          return true;
        default:
          return false;
      }
    });
  // A full lead notification is the suggested email template.
  return simple.includes("send_lead_notification")
    ? [
        "send_lead_notification",
        ...simple.filter((actionType) => actionType !== "send_lead_notification"),
      ]
    : simple;
}

function makeAction(
  actionType: string,
  eventType: string,
  instanceId: string,
  destination: string,
  email: boolean,
): BindingActionWire {
  const message = t(NOTIFY_MESSAGE_KEYS[eventType] ?? "integrations.notify_generic", {
    event: humanEvent(eventType),
  });
  let payload: Record<string, unknown>;
  switch (actionType) {
    case "intake_lead":
      payload = {
        lead_id: { $event: "lead_id" },
        source_type: { $event: "source_type" },
        source_id: { $event: "source_id" },
        classification: { $event: "classification" },
      };
      break;
    case "send_lead_notification":
      payload = {
        lead_id: { $event: "lead_id" },
        to: { $literal: destination },
      };
      break;
    case "post_message":
      payload = { message: { $literal: message } };
      break;
    default:
      payload = email
        ? {
            to: { $literal: destination },
            subject: { $literal: message },
            text: { $literal: message },
          }
        : { text: { $literal: message } };
      break;
  }
  return { instance_id: instanceId, action_type: actionType, payload_mapping: payload };
}

export function deliveryStatusLabel(status: string): string {
  const key = STATUS_LABEL_KEYS[status];
  return key === undefined ? status : t(key);
}

function BindingsTab(props: {
  readonly instanceId: string | null;
  readonly onClearFilter: () => void;
}) {
  const auth = useAuth();
  const toast = useToast();
  const [bindings, setBindings] = useState<BindingWire[] | null>(null);
  const [instances, setInstances] = useState<InstanceWire[] | null>(null);
  const [connectors, setConnectors] = useState<ConnectorSummary[] | null>(null);
  const [editor, setEditor] = useState<BindingWire | "create" | null>(null);
  const [check, setCheck] = useState<DeliveryCheck | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    void Promise.all([
      apiGet<{ items: BindingWire[] }>("/integrations/bindings"),
      apiGet<{ items: InstanceWire[] }>("/integrations/instances"),
      apiGet<{ items: ConnectorSummary[] }>("/integrations/connectors"),
    ])
      .then(([bindingsPage, instancesPage, connectorsPage]) => {
        setBindings(bindingsPage.items);
        setInstances(instancesPage.items);
        setConnectors(connectorsPage.items);
      })
      .catch((cause: Error) => setError(cause.message));
  }, []);
  useEffect(load, [load]);
  if (error !== null) return <ErrorPanel message={error} />;
  if (bindings === null || instances === null || connectors === null) return <Spinner />;

  const instanceFilter = props.instanceId;
  const selected = instances.find((item) => item.id === instanceFilter);
  const visible =
    instanceFilter === null
      ? bindings
      : bindings.filter((binding) =>
          binding.actions.some((action) => action.instance_id === instanceFilter),
        );

  const toggle = (binding: BindingWire, enabled: boolean) => {
    setChanging(binding.id);
    void apiPatch<BindingWire>(`/integrations/bindings/${binding.id}`, { enabled })
      .then((saved) => {
        setBindings(
          (current) => current?.map((item) => (item.id === saved.id ? saved : item)) ?? null,
        );
        toast(t("integrations.binding_saved"), "success");
      })
      .catch((cause: ApiError) => toast(errorText(cause.code) ?? cause.message, "error"))
      .finally(() => setChanging(null));
  };

  return (
    <div className="pcms-stack">
      <div className="pcms-toolbar">
        {instanceFilter !== null ? (
          <>
            <span>{selected?.name}</span>
            <Button size="sm" onClick={props.onClearFilter}>
              {t("integrations.show_all_bindings")}
            </Button>
          </>
        ) : null}
        <span className="pcms-toolbar__spacer" />
        {auth.can("integrations.configure") && instances.length > 0 ? (
          <Button size="sm" variant="primary" onClick={() => setEditor("create")}>
            {t("integrations.add_binding")}
          </Button>
        ) : null}
      </div>
      {editor !== null ? (
        <BindingDialog
          instances={
            selected === undefined
              ? instances
              : [selected, ...instances.filter((item) => item.id !== selected.id)]
          }
          connectors={connectors}
          binding={editor === "create" ? undefined : editor}
          onClose={() => setEditor(null)}
          onSaved={load}
        />
      ) : null}
      {check !== null ? <DeliveryCheckDialog check={check} onClose={() => setCheck(null)} /> : null}
      {visible.length === 0 ? (
        <EmptyState
          title={t("integrations.bindings_empty_title")}
          hint={t("integrations.bindings_empty_hint")}
        />
      ) : (
        visible.map((binding) => (
          <Card key={binding.id} title={humanEvent(binding.event_type)}>
            <div className="pcms-row">
              <Badge tone={binding.enabled ? "success" : "neutral"}>
                {t(
                  binding.enabled
                    ? "integrations.binding_enabled"
                    : "integrations.binding_disabled",
                )}
              </Badge>
              <span className="pcms-picker-row__meta">{binding.event_type}</span>
              {auth.can("integrations.configure") &&
              (auth.can("leads.read") ||
                !binding.actions.some(
                  (action) => action.action_type === "send_lead_notification",
                )) ? (
                <>
                  <Button onClick={() => setEditor(binding)}>
                    {t("integrations.edit_binding")}
                  </Button>
                  <Switch
                    checked={binding.enabled}
                    label={t("integrations.binding_active")}
                    disabled={changing !== null}
                    onChange={(enabled) => toggle(binding, enabled)}
                  />
                </>
              ) : null}
              {binding.enabled &&
              binding.event_type === "LeadCreated" &&
              binding.actions.some((action) =>
                instances.some(
                  (instance) => instance.id === action.instance_id && instance.enabled,
                ),
              ) &&
              auth.can("integrations.deliveries.read") ? (
                <Button onClick={() => setCheck({ bindingId: binding.id, since: Date.now() })}>
                  {t("integrations.check_delivery")}
                </Button>
              ) : null}
            </div>
            <ul>
              {binding.actions.map((action, index) => {
                const instance = instances.find((item) => item.id === action.instance_id);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: action position identifies a binding action.
                  <li key={index}>
                    {instance?.name ?? action.instance_id} ·{" "}
                    {actionLabel(action.action_type, instance?.connector_type ?? "")}
                  </li>
                );
              })}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

interface ActionDraft {
  readonly instanceId: string;
  readonly actionType: string;
  readonly destination: string;
  readonly saved?: BindingActionWire;
}

function draftFrom(action: BindingActionWire): ActionDraft {
  const to = action.payload_mapping["to"] as { $literal?: unknown } | undefined;
  return {
    instanceId: action.instance_id,
    actionType: action.action_type,
    destination: typeof to?.$literal === "string" ? to.$literal : "",
    saved: action,
  };
}

const LEAD_FILTER_FIELDS = ["source_type", "form_definition_id", "classification"] as const;
type LeadFilterField = (typeof LEAD_FILTER_FIELDS)[number];
const LEAD_SOURCE_KEYS: Readonly<Record<string, string>> = {
  FORM_SUBMISSION: "integrations.source_form",
  QUIZ_RUN: "integrations.source_quiz",
};

function BindingDialog(props: {
  readonly instances: readonly InstanceWire[];
  readonly connectors: readonly ConnectorSummary[];
  readonly binding?: BindingWire | undefined;
  readonly proposal?: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const toast = useToast();
  const auth = useAuth();
  const formId = useId();
  const saved = props.binding;
  const canReadLeads = auth.can("leads.read");
  const canReadForms = auth.can("forms.read_definition");
  const connectorFor = (id: string) =>
    props.connectors.find(
      (connector) =>
        connector.connector_type === props.instances.find((item) => item.id === id)?.connector_type,
    );
  const [eventType, setEventType] = useState(saved?.event_type ?? "LeadCreated");
  const [enabled, setEnabled] = useState(saved?.enabled ?? false);
  const [actions, setActions] = useState<ActionDraft[]>(() => {
    if (saved !== undefined) return saved.actions.map(draftFrom);
    const instanceId = props.instances[0]?.id ?? "";
    return [
      {
        instanceId,
        actionType: availableActions(connectorFor(instanceId), eventType, canReadLeads)[0] ?? "",
        destination: "",
      },
    ];
  });
  const [filters, setFilters] = useState<Partial<Record<LeadFilterField, string>>>({});
  const [forms, setForms] = useState<readonly { id: string; title: string }[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!canReadForms || eventType !== "LeadCreated") return;
    void apiGet<{ items: { id: string; title: string }[] }>("/forms")
      .then((page) => setForms(page.items))
      .catch(() => setFormError(t("integrations.forms_unavailable")));
  }, [canReadForms, eventType]);

  const originalConditions = saved?.conditions ?? [];
  const simpleCondition = (field: LeadFilterField) => {
    const terms = originalConditions.filter((item) => item.field === field);
    const condition = terms[0];
    return terms.length === 1 && condition?.op === "eq" && typeof condition.value === "string"
      ? condition
      : undefined;
  };
  const filterLocked = (field: LeadFilterField) => {
    const original = simpleCondition(field);
    return (
      originalConditions.some((item) => item.field === field && item !== original) ||
      (field === "source_type" &&
        original !== undefined &&
        !Object.hasOwn(LEAD_SOURCE_KEYS, String(original.value)))
    );
  };
  const filterValue = (field: LeadFilterField) =>
    filters[field] ?? String(simpleCondition(field)?.value ?? "");
  const hasCustomConditions = originalConditions.some((item) => {
    const field = LEAD_FILTER_FIELDS.find((candidate) => candidate === item.field);
    return field === undefined || filterLocked(field) || eventType !== "LeadCreated";
  });

  const resetAction = (draft: ActionDraft, instanceId: string, nextEvent: string): ActionDraft => ({
    instanceId,
    actionType: availableActions(connectorFor(instanceId), nextEvent, canReadLeads)[0] ?? "",
    destination: draft.destination,
  });

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (actions.length === 0 || actions.some((draft) => draft.actionType === "")) {
      setError(t("integrations.binding_no_default_action"));
      return;
    }
    const updatedActions = actions.map((draft) => {
      const email = connectorFor(draft.instanceId)?.connector_type === "email";
      if (draft.saved !== undefined) {
        if (draft.destination === draftFrom(draft.saved).destination) return draft.saved;
        return {
          ...draft.saved,
          payload_mapping: { ...draft.saved.payload_mapping, to: { $literal: draft.destination } },
        };
      }
      return makeAction(draft.actionType, eventType, draft.instanceId, draft.destination, email);
    });
    const conditions = [
      ...originalConditions.filter(
        (condition) =>
          !LEAD_FILTER_FIELDS.some(
            (field) => filters[field] !== undefined && simpleCondition(field) === condition,
          ),
      ),
      ...LEAD_FILTER_FIELDS.flatMap((field) => {
        const value = filters[field]?.trim();
        return value ? [{ field, op: "eq", value }] : [];
      }),
    ];
    setBusy(true);
    try {
      if (saved === undefined) {
        if (props.proposal) {
          const current = await apiGet<{ items: BindingWire[] }>("/integrations/bindings");
          if (
            current.items.some(
              (binding) =>
                binding.event_type === eventType &&
                binding.actions.some((action) =>
                  updatedActions.some(
                    (draft) =>
                      draft.instance_id === action.instance_id &&
                      draft.action_type === action.action_type,
                  ),
                ),
            )
          ) {
            setError(t("integrations.binding_already_exists"));
            props.onSaved();
            return;
          }
        }
        await apiPost("/integrations/bindings", {
          event_type: eventType,
          enabled,
          actions: updatedActions,
          conditions,
        });
      } else {
        await apiPatch(`/integrations/bindings/${saved.id}`, {
          enabled,
          ...(updatedActions.some((action, index) => action !== saved.actions[index])
            ? { actions: updatedActions }
            : {}),
          ...(Object.keys(filters).length > 0 ? { conditions } : {}),
        });
      }
      toast(
        t(saved === undefined ? "integrations.binding_created" : "integrations.binding_saved"),
        "success",
      );
      props.onSaved();
      props.onClose();
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? (errorText(cause.code) ?? cause.message)
          : (cause as Error).message,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) props.onClose();
      }}
      title={t(
        props.proposal
          ? "integrations.configure_delivery"
          : saved === undefined
            ? "integrations.binding_create_title"
            : "integrations.binding_edit_title",
      )}
      footer={
        <>
          <Button disabled={busy} onClick={props.onClose}>
            {t("cancel")}
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={busy}>
            {t(busy ? "saving" : "save")}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {saved === undefined && !props.proposal ? (
          <Field label={t("integrations.binding_when")} required>
            <Select
              name="event_type"
              value={eventType}
              onChange={(event) => {
                const next = event.target.value;
                setEventType(next);
                setActions((current) =>
                  current.map((draft) => resetAction(draft, draft.instanceId, next)),
                );
                setFilters({});
              }}
            >
              {Object.keys(EVENT_LABEL_KEYS).map((type) => (
                <option key={type} value={type}>
                  {humanEvent(type)}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <p>{humanEvent(eventType)}</p>
        )}
        {eventType === "LeadCreated" ? (
          <>
            {!filterLocked("source_type") ? (
              <Field label={t("integrations.binding_source")}>
                <Select
                  name="source_type"
                  value={filterValue("source_type")}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFilters((current) => ({
                      ...current,
                      source_type: value,
                      ...(value === "QUIZ_RUN" &&
                      !filterLocked("form_definition_id") &&
                      canReadForms
                        ? { form_definition_id: "" }
                        : {}),
                    }));
                  }}
                >
                  <option value="">{t("integrations.source_any")}</option>
                  {Object.entries(LEAD_SOURCE_KEYS).map(([value, key]) => (
                    <option key={value} value={value}>
                      {t(key)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {canReadForms &&
            !filterLocked("form_definition_id") &&
            filterValue("source_type") !== "QUIZ_RUN" ? (
              <Field
                label={t("integrations.binding_form")}
                {...(formError === null ? {} : { error: formError })}
              >
                <Select
                  name="form_definition_id"
                  value={filterValue("form_definition_id")}
                  disabled={forms === null}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      form_definition_id: event.target.value,
                    }))
                  }
                >
                  <option value="">{t("integrations.form_any")}</option>
                  {filterValue("form_definition_id") &&
                  !forms?.some((item) => item.id === filterValue("form_definition_id")) ? (
                    <option value={filterValue("form_definition_id")}>
                      {t("integrations.form_original")}
                    </option>
                  ) : null}
                  {forms?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {!filterLocked("classification") ? (
              <Field
                label={t("integrations.binding_classification")}
                hint={t("integrations.binding_classification_hint")}
              >
                <Input
                  name="classification"
                  value={filterValue("classification")}
                  maxLength={120}
                  onChange={(event) =>
                    setFilters((current) => ({ ...current, classification: event.target.value }))
                  }
                />
              </Field>
            ) : null}
          </>
        ) : null}
        {hasCustomConditions ? (
          <p className="pcms-field__hint">{t("integrations.binding_custom_conditions")}</p>
        ) : null}
        {actions.map((draft, index) => {
          const connector = connectorFor(draft.instanceId);
          const email = connector?.connector_type === "email";
          const options = availableActions(connector, eventType, canReadLeads);
          const locked =
            draft.saved !== undefined &&
            (!options.includes(draft.actionType) ||
              (email && draftFrom(draft.saved).destination === ""));
          const update = (next: ActionDraft) =>
            setActions((current) =>
              current.map((item, itemIndex) => (itemIndex === index ? next : item)),
            );
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: editing preserves the original action positions.
            <fieldset key={index} className="pcms-fieldset" disabled={busy || locked}>
              <legend>{t("integrations.binding_action_number", { index: index + 1 })}</legend>
              <Field label={t("integrations.binding_where")} required>
                <Select
                  name={`instance_${index}`}
                  value={draft.instanceId}
                  onChange={(event) => update(resetAction(draft, event.target.value, eventType))}
                >
                  {!props.instances.some((item) => item.id === draft.instanceId) ? (
                    <option value={draft.instanceId}>{draft.instanceId}</option>
                  ) : null}
                  {props.instances.map((item) => (
                    <option key={item.id} value={item.id}>
                      {`${item.name} — ${connectorTitle(props.connectors, item.connector_type)}`}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("integrations.binding_action_preview")} required>
                <Select
                  name={`action_${index}`}
                  value={draft.actionType}
                  onChange={(event) =>
                    update({
                      instanceId: draft.instanceId,
                      actionType: event.target.value,
                      destination: draft.destination,
                    })
                  }
                >
                  {!options.includes(draft.actionType) ? (
                    <option value={draft.actionType}>
                      {draft.actionType
                        ? actionLabel(draft.actionType, connector?.connector_type ?? "")
                        : "—"}
                    </option>
                  ) : null}
                  {options.map((type) => (
                    <option key={type} value={type}>
                      {actionLabel(type, connector?.connector_type ?? "")}
                    </option>
                  ))}
                </Select>
              </Field>
              {email && !locked ? (
                <Field
                  label={t("integrations.binding_email_destination")}
                  required
                  {...(draft.actionType === "send_lead_notification"
                    ? { hint: t("integrations.binding_email_approval") }
                    : eventType === "LeadCreated" &&
                        draft.actionType === "send_message" &&
                        canReadLeads
                      ? { hint: t("integrations.binding_email_brief") }
                      : {})}
                >
                  <Input
                    name={`email_${index}`}
                    type="email"
                    required
                    maxLength={320}
                    autoCapitalize="none"
                    spellCheck={false}
                    value={draft.destination}
                    onChange={(event) => update({ ...draft, destination: event.target.value })}
                  />
                </Field>
              ) : null}
              {locked ? (
                <p className="pcms-field__hint">{t("integrations.binding_custom_action")}</p>
              ) : null}
            </fieldset>
          );
        })}
        <Switch checked={enabled} label={t("integrations.binding_active")} onChange={setEnabled} />
        {error !== null ? (
          <div className="pcms-field__error" role="alert">
            {error}
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}

function DeliveryCheckDialog(props: {
  readonly check: DeliveryCheck;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open wide title={t("integrations.check_delivery")} onClose={props.onClose}>
      <p>{t("integrations.check_delivery_submit")}</p>
      <p className="pcms-field__hint">{t("integrations.check_delivery_identify")}</p>
      <DeliveriesTab check={props.check} />
    </Dialog>
  );
}

function DeliveriesTab(props: { readonly failuresOnly?: boolean; readonly check?: DeliveryCheck }) {
  const auth = useAuth();
  const [deliveries, setDeliveries] = useState<DeliveryWire[] | null>(null);
  const [instances, setInstances] = useState<InstanceWire[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [attemptsFor, setAttemptsFor] = useState<{ id: string; attempts: AttemptWire[] } | null>(
    null,
  );
  const load = useCallback(() => {
    setRefreshing(true);
    setError(null);
    const params = new URLSearchParams();
    if (props.check?.instanceId !== undefined) params.set("instance_id", props.check.instanceId);
    if (props.check?.bindingId !== undefined) params.set("binding_id", props.check.bindingId);
    // The list op filters by a single status: the failures view must merge
    // both failure states or permanent dead-letters stay invisible here.
    const failuresPage = props.failuresOnly
      ? Promise.all([
          apiGet<{ items: DeliveryWire[] }>("/integrations/deliveries?status=FAILED_RETRYABLE"),
          apiGet<{ items: DeliveryWire[] }>("/integrations/deliveries?status=FAILED_PERMANENT"),
        ]).then(([retryable, permanent]) => ({
          items: [...retryable.items, ...permanent.items],
        }))
      : apiGet<{ items: DeliveryWire[] }>(
          params.size === 0 ? "/integrations/deliveries" : `/integrations/deliveries?${params}`,
        );
    void Promise.all([failuresPage, apiGet<{ items: InstanceWire[] }>("/integrations/instances")])
      .then(([deliveriesPage, instancesPage]) => {
        setDeliveries(
          deliveriesPage.items.filter(
            (delivery) =>
              props.check === undefined ||
              (delivery.event_type === "LeadCreated" &&
                Date.parse(delivery.created_at) >= props.check.since),
          ),
        );
        setInstances(instancesPage.items);
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setRefreshing(false));
  }, [props.failuresOnly, props.check]);
  useEffect(() => {
    load();
  }, [load]);
  const refresh =
    props.check === undefined ? null : (
      <Button onClick={load} disabled={refreshing}>
        {t("integrations.refresh_delivery")}
      </Button>
    );
  if (error !== null)
    return (
      <>
        <ErrorPanel message={error} />
        {refresh}
      </>
    );
  if (deliveries === null || instances === null) return <Spinner />;
  if (deliveries.length === 0) {
    return (
      <>
        {refresh}
        <EmptyState
          title={t(
            props.check !== undefined
              ? "integrations.check_delivery_empty"
              : props.failuresOnly === true
                ? "integrations.deliveries_empty_failures"
                : "integrations.deliveries_empty_none",
          )}
          hint={t(
            props.check === undefined
              ? "integrations.deliveries_empty_hint"
              : "integrations.check_delivery_empty_hint",
          )}
        />
      </>
    );
  }
  return (
    <div
      className="pcms-stack"
      data-testid={props.failuresOnly === true ? "delivery-failures" : "delivery-list"}
    >
      {refresh}
      {deliveries.map((delivery) => {
        const instance = instances.find((item) => item.id === delivery.instance_id);
        return (
          <Card key={delivery.id} title={humanEvent(delivery.event_type)}>
            <div className="pcms-row">
              <StatusBadge status={delivery.status} />
              <span>{instance?.name ?? delivery.instance_id}</span>
              {props.check !== undefined ? (
                <>
                  <span>{actionLabel(delivery.action_type, instance?.connector_type ?? "")}</span>
                  <time dateTime={delivery.created_at}>
                    {new Date(delivery.created_at).toLocaleString()}
                  </time>
                  <span className="pcms-picker-row__meta">{delivery.outbox_event_id}</span>
                </>
              ) : null}
              <span>
                {t("integrations.attempts")} {delivery.attempt_count}/{delivery.max_attempts}
              </span>
              {delivery.external_id !== undefined && delivery.external_id !== null ? (
                <span className="pcms-picker-row__meta">
                  {t("integrations.external_id")}: {delivery.external_id}
                </span>
              ) : null}
              {delivery.last_error_code !== null && delivery.last_error_code !== undefined && (
                <Badge tone="danger">{delivery.last_error_code}</Badge>
              )}
              {auth.can("integrations.deliveries.read") && (
                <Button
                  onClick={() => {
                    void apiGet<{ attempts: AttemptWire[] }>(
                      `/integrations/deliveries/${delivery.id}`,
                    )
                      .then((detail) =>
                        setAttemptsFor({ id: delivery.id, attempts: detail.attempts }),
                      )
                      .catch((cause: Error) => setError(cause.message));
                  }}
                >
                  {t("integrations.attempts_history")}
                </Button>
              )}
              {props.check === undefined && auth.can("integrations.retry") && (
                <Button
                  onClick={() => {
                    void apiPost(`/integrations/deliveries/${delivery.id}/retry`)
                      .then(load)
                      .catch((cause: Error) => setError(cause.message));
                  }}
                >
                  {t("integrations.retry")}
                </Button>
              )}
            </div>
            {attemptsFor?.id === delivery.id && (
              <ul data-testid="attempt-history">
                {attemptsFor.attempts.map((attempt) => {
                  const field = hqRejectedField(attempt);
                  return (
                    <li key={attempt.attempt_no}>
                      {t("integrations.attempt")} {attempt.attempt_no}:{" "}
                      {deliveryStatusLabel(attempt.result)}
                      {attempt.provider_error_code ? ` — ${attempt.provider_error_code}` : ""}
                      {field === null ? null : (
                        <>
                          {" "}
                          · <span>{t("integrations.hq_field_rejected", { field })}</span>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function InboundTab() {
  const [events, setEvents] = useState<InboundWire[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void apiGet<{ items: InboundWire[] }>("/integrations/inbound-events")
      .then((page) => setEvents(page.items))
      .catch((cause: Error) => setError(cause.message));
  }, []);
  if (error !== null) return <ErrorPanel message={error} />;
  if (events === null) return <Spinner />;
  if (events.length === 0) {
    return (
      <EmptyState
        title={t("integrations.inbound_empty_title")}
        hint={t("integrations.inbound_empty_hint")}
      />
    );
  }
  return (
    <div className="pcms-stack">
      {events.map((event) => (
        <Card key={event.id} title={event.event_type ?? t("integrations.inbound_no_type")}>
          <div className="pcms-row">
            <StatusBadge status={event.status} />
            <span>{event.source_type}</span>
            {event.error_code !== null && <Badge tone="danger">{event.error_code}</Badge>}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function IntegrationsScreen() {
  const auth = useAuth();
  const [tab, setTab] = useState("connections");
  const [bindingInstanceId, setBindingInstanceId] = useState<string | null>(null);
  const tabs = [
    ...(auth.can("integrations.read")
      ? [{ id: "connections", title: t("integrations.tab_connections") }]
      : []),
    ...(auth.can("integrations.read")
      ? [{ id: "bindings", title: t("integrations.tab_bindings") }]
      : []),
    ...(auth.can("integrations.deliveries.read")
      ? [{ id: "deliveries", title: t("integrations.tab_deliveries") }]
      : []),
    ...(auth.can("integrations.retry")
      ? [{ id: "failures", title: t("integrations.tab_failures") }]
      : []),
    ...(auth.can("integrations.inbound.read")
      ? [{ id: "inbound", title: t("integrations.tab_inbound") }]
      : []),
  ];
  const active = tabs.some((item) => item.id === tab) ? tab : (tabs[0]?.id ?? "");
  return (
    <div className="pcms-screen" data-testid="integrations-screen">
      <h1>{t("integrations.title")}</h1>
      {tabs.length === 0 ? (
        <EmptyState title={t("integrations.denied_title")} hint={t("integrations.denied_hint")} />
      ) : (
        <>
          <Tabs
            items={tabs}
            active={active}
            onSelect={(next) => {
              setBindingInstanceId(null);
              setTab(next);
            }}
            label={t("integrations.sections_label")}
          />
          {active === "connections" && (
            <div
              role="tabpanel"
              id="panel-connections"
              aria-label={t("integrations.tab_connections")}
            >
              <MailSettingsCard />
              <ConnectionsTab
                onManage={(instanceId) => {
                  setBindingInstanceId(instanceId);
                  setTab("bindings");
                }}
              />
            </div>
          )}
          {active === "bindings" && (
            <div role="tabpanel" id="panel-bindings" aria-label={t("integrations.tab_bindings")}>
              <BindingsTab
                instanceId={bindingInstanceId}
                onClearFilter={() => setBindingInstanceId(null)}
              />
            </div>
          )}
          {active === "deliveries" && (
            <div
              role="tabpanel"
              id="panel-deliveries"
              aria-label={t("integrations.tab_deliveries")}
            >
              <DeliveriesTab />
            </div>
          )}
          {active === "failures" && (
            <div
              role="tabpanel"
              id="panel-failures"
              aria-label={t("integrations.tab_failures_aria")}
            >
              <DeliveriesTab failuresOnly />
            </div>
          )}
          {active === "inbound" && (
            <div role="tabpanel" id="panel-inbound" aria-label={t("integrations.tab_inbound")}>
              <InboundTab />
            </div>
          )}
        </>
      )}
    </div>
  );
}
