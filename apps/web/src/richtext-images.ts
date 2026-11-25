import { type DbPool, isStableId } from "@pcms/core";
import {
  getAssetsByIds,
  listVariantsForAssets,
  RICHTEXT_IMAGE_PRESET_ID,
  variantPublicUrl,
} from "@pcms/media";
import type { RichTextResolvedImage } from "@pcms/themes";

const LOCAL_VARIANT_URL =
  /^\/media\/a\/([^/]+)\/v([1-9][0-9]{0,9})\/[a-z][a-z0-9_-]{0,63}-[a-f0-9]{16}\.(?:avif|webp|jpg|png)$/;

export async function resolveRichTextImages(
  pool: DbPool,
  mediaIds: ReadonlySet<string>,
  literalUrls: ReadonlySet<string>,
  mediaVersions: Readonly<Record<string, number>> | null | undefined,
) {
  const literalVersions = new Map<string, Set<number>>();
  for (const src of literalUrls) {
    const match = LOCAL_VARIANT_URL.exec(src);
    if (!match || !isStableId(match[1])) continue;
    const assetId = match[1];
    const versionNo = Number(match[2]);
    if (versionNo > 2_147_483_647) continue;
    const versions = literalVersions.get(assetId) ?? new Set<number>();
    versions.add(versionNo);
    literalVersions.set(assetId, versions);
  }
  const ids = [...new Set([...mediaIds, ...literalVersions.keys()])];
  const sources = new Map<string, RichTextResolvedImage>();
  const sizes = new Map<string, Pick<RichTextResolvedImage, "width" | "height">>();
  for (let offset = 0; offset < ids.length; offset += 500) {
    const assets = (await getAssetsByIds(pool, ids.slice(offset, offset + 500))).filter(
      (asset) => asset.kind === "image",
    );
    const nativeVersions = new Map<string, number>();
    const variants = await listVariantsForAssets(
      pool,
      assets.flatMap((asset) => {
        const versions = new Set(literalVersions.get(asset.id));
        if (asset.archivedAt === null && mediaIds.has(asset.id)) {
          const versionNo = mediaVersions?.[asset.id] ?? asset.currentVersionNo;
          nativeVersions.set(asset.id, versionNo);
          versions.add(versionNo);
        }
        return [...versions].map((versionNo) => ({ assetId: asset.id, versionNo }));
      }),
    );
    for (const variant of variants) {
      const native =
        variant.presetId === RICHTEXT_IMAGE_PRESET_ID &&
        nativeVersions.get(variant.assetId) === variant.versionNo &&
        !sources.has(variant.assetId);
      const literal = literalVersions.get(variant.assetId)?.has(variant.versionNo);
      if (!native && !literal) continue;
      const src = variantPublicUrl(variant);
      const { width, height } = variant;
      if (native) sources.set(variant.assetId, { src, width, height });
      if (literal && literalUrls.has(src)) sizes.set(src, { width, height });
    }
  }
  return { sources, sizes: Object.fromEntries(sizes) };
}
