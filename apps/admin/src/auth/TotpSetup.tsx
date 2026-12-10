import { type FormEvent, useState } from "react";
import { ApiError, apiPost } from "../api/client.js";
import { Button, ErrorPanel, Field, Input } from "../design/ui.js";
import { errorText, t } from "../i18n/index.js";
import { useAuth } from "./AuthContext.js";

interface Enrollment {
  readonly enrollment_id: string;
  readonly secret_base32: string;
}

export function TotpSetup({ onDone }: { readonly onDone?: () => void }) {
  const auth = useAuth();
  const [setup, setSetup] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const showError = (cause: unknown) => {
    setError(
      cause instanceof ApiError
        ? (errorText(cause.code) ?? cause.message)
        : t("login_mfa_setup_error"),
    );
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    setSetup(null);
    setCode("");
    try {
      setSetup(await apiPost<Enrollment>("/auth/mfa/setup"));
    } catch (cause) {
      showError(cause);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (setup === null) return;
    setBusy(true);
    setError(null);
    try {
      await auth.confirmTotpSetup(setup.enrollment_id, code);
      setSetup(null);
      onDone?.();
    } catch (cause) {
      showError(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="pcms-mfa-form" method="post" onSubmit={confirm}>
      {error === null ? null : <ErrorPanel message={error} />}
      {setup === null ? (
        <p>{t("login_mfa_setup_intro")}</p>
      ) : (
        <>
          <p>{t("login_mfa_setup_hint")}</p>
          <Field label={t("login_mfa_setup_key")}>
            <Input
              name="authenticator-key"
              readOnly
              value={setup.secret_base32}
              autoComplete="off"
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <Field label={t("login_mfa_code")} required>
            <Input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              autoFocus
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
            />
          </Field>
          <Button variant="primary" type="submit" disabled={busy}>
            {t("login_mfa_setup_confirm")}
          </Button>
        </>
      )}
      <Button
        variant={setup === null ? "primary" : "secondary"}
        type="button"
        disabled={busy}
        onClick={() => void start()}
      >
        {t(setup === null ? "login_mfa_setup_start" : "login_mfa_setup_restart")}
      </Button>
    </form>
  );
}
