import type { BlockNodeWire } from "../../../api/blocks.js";
import { t } from "../../../i18n/index.js";

/** Preserve separation between paragraphs and the original spacing between inline runs. */
function extractText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null) return "";
  const node = value as { type?: string; text?: unknown; content?: unknown };
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return node.type === "hard_break" ? " " : "";
  const inline = node.type === "paragraph" || node.type === "heading" || node.type === "link";
  return node.content.map(extractText).join(inline ? "" : " ");
}

function excerpt(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  const characters = Array.from(normalized);
  if (characters.length <= 60) return normalized;
  return `${characters.slice(0, 59).join("").trimEnd()}…`;
}

export function summaryOf(block: BlockNodeWire): string {
  for (const key of [
    "text",
    "title",
    "question",
    "code",
    "formula",
    "body",
    "rich_text",
    "caption",
  ]) {
    const value = block.props[key];
    const text = excerpt(extractText(value));
    if (text !== "") return text;
  }
  const { media_id: mediaId, items } = block.props;
  if (typeof mediaId === "string" && mediaId.trim()) return t("blocks.summary_media");
  if (Array.isArray(items) && items.length > 0)
    return t("blocks.summary_items", { n: items.length });
  return t("blocks.summary_empty");
}
