import { useState } from "react";
import { apiPost } from "../api/client.js";
import { Button, ErrorPanel } from "../design/ui.js";
import { t } from "../i18n/index.js";

export function OidcLinkScreen({ operatorCode }: { operatorCode: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setBusy(true);
    setFailed(false);
    try {
      const { location } = await apiPost<{ location: string }>(
        "/auth/oidc/link",
        operatorCode ? { operator_code: operatorCode } : {},
      );
      window.location.replace(location);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <main className="pcms-login">
      <section className="pcms-login__panel">
        <div className="pcms-login__card">
          <h1>{t("login_oidc_link")}</h1>
          <p>{t("login_oidc_link_hint")}</p>
          {failed ? <ErrorPanel message={t("login_oidc_link_failed")} /> : null}
          <Button type="button" variant="primary" disabled={busy} onClick={() => void start()}>
            {t("login_oidc_link")}
          </Button>
        </div>
      </section>
    </main>
  );
}
