import { useEffect, useState } from "react";
import { ApiError, apiGet, describeApiError } from "../../api/client.js";
import { Dialog } from "../../design/dialog.js";
import { Button, Field, Input, Spinner } from "../../design/ui.js";
import { errorText, t } from "../../i18n/index.js";

export function PublishAddressDialog(props: {
  readonly entryId: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly onPublish: (path: string) => Promise<boolean>;
}) {
  const [path, setPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiGet<{ proposal: string }>(`/entries/${encodeURIComponent(props.entryId)}/route`)
      .then(({ proposal }) => {
        if (active) setPath(proposal);
      })
      .catch(() => {
        if (active) setError(t("route.load_failed"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [props.entryId]);

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) props.onClose();
      }}
      title={t("publication.address_action")}
    >
      <p>
        <strong>{props.title}</strong>
      </p>
      <p>{t("publication.address_explanation")}</p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || loading) return;
          setBusy(true);
          setError(null);
          try {
            if (await props.onPublish(path.trim())) props.onClose();
          } catch (caught) {
            setError(
              caught instanceof ApiError
                ? (errorText(caught.code) ?? describeApiError(caught))
                : t("publication_failed_generic"),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={t("publication.address_label")} hint={t("publication.address_hint")}>
          <Input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            disabled={loading || busy}
            required
            maxLength={500}
          />
        </Field>
        {loading && <Spinner />}
        {error !== null && (
          <p className="pcms-field__error" role="alert">
            {error}
          </p>
        )}
        <div className="pcms-actions-row">
          <Button disabled={busy} onClick={props.onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || loading || path.trim() === ""}>
            {t(busy ? "editor_publishing" : "publication.publish_on_site")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
