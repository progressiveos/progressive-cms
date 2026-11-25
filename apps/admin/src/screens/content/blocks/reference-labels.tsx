import { useEffect, useState } from "react";
import { Icon } from "../../../design/ui.js";
import { t } from "../../../i18n/index.js";
import { loadEntryTitles, loadMediaMeta, type MediaSummaryWire } from "../fields/pickers.js";

export function MediaReferenceLabel({ id }: { readonly id: string }) {
  const [asset, setAsset] = useState<MediaSummaryWire | null>();
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void loadMediaMeta(encodeURIComponent(id)).then(
      (meta) => {
        if (live) setAsset(meta);
      },
      () => {
        if (live) setAsset(null);
      },
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (asset === undefined)
    return <span className="pcms-field__hint">{t("blocks.ref_loading")}</span>;
  if (asset === null || asset.archivedAt != null) return <span>{t("media_missing")}</span>;
  return (
    <span className="pcms-block-ref__media">
      {asset.kind === "image" && !thumbnailFailed ? (
        <img
          className="pcms-mediafield__thumb pcms-mediafield__thumb--sm"
          src={`/api/v1/media/${encodeURIComponent(id)}/file?preview=thumbnail`}
          alt=""
          loading="lazy"
          onError={() => setThumbnailFailed(true)}
        />
      ) : (
        <span className="pcms-mediafield__thumb pcms-mediafield__thumb--sm">
          <Icon name={thumbnailFailed ? "warning" : "file"} />
        </span>
      )}
      <span className="pcms-mediafield__name">
        {asset.title?.trim() || asset.filenameOriginal}
        {thumbnailFailed ? (
          <small className="pcms-block-ref__preview-error">
            {t("blocks.ref_thumbnail_missing")}
          </small>
        ) : null}
      </span>
    </span>
  );
}

export function EntryReferenceLabel({ id }: { readonly id: string }) {
  const [title, setTitle] = useState<string | null>();
  useEffect(() => {
    let live = true;
    void loadEntryTitles().then(
      (titles) => {
        if (live) setTitle(titles.get(id) ?? null);
      },
      () => {
        if (live) setTitle(null);
      },
    );
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <span className="pcms-block-ref__title">
      {title === undefined
        ? t("relation_loading")
        : title === null
          ? t("blocks.ref_entry_missing")
          : title === id || title.trim() === ""
            ? t("tree_untitled")
            : title}
    </span>
  );
}
