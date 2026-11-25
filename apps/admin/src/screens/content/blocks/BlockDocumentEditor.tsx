import { useEffect, useId, useRef, useState } from "react";
import {
  type BlockDocumentWire,
  type BlockNodeWire,
  type BlockSchemaWire,
  type BlockTypeSummary,
  getBlockSchema,
  listBlockTypes,
  type ValidateBlockResultWire,
  validateBlock,
} from "../../../api/blocks.js";
import { ConfirmDialog, Dialog } from "../../../design/dialog.js";
import { Tooltip } from "../../../design/tooltip.js";
import { Badge, Button, Field, Icon, Select } from "../../../design/ui.js";
import { t } from "../../../i18n/index.js";
import { stableId } from "../fields/field-utils.js";
import {
  blockIssueField,
  blockIssueText,
  duplicateBlockProps,
  JsonPropsForm,
} from "./JsonPropsForm.js";
import { summaryOf } from "./summary.js";
import "./block-editor.css";

const BLOCK_GROUPS = {
  structure: ["text", "heading", "list", "table", "quote", "callout", "code", "faq", "timeline"],
  media: ["image", "gallery", "video", "video_gallery", "audio", "documents", "map"],
  interaction: ["cta", "form", "quiz", "calculator", "related_content"],
};

function blockTitle(type: string): string {
  const key = `blocks.block_${type}`;
  const title = t(key);
  if (title !== `[${key}]`) return title;
  const words = type.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface RemovedBlock {
  readonly block: BlockNodeWire;
  readonly index: number;
  readonly before: string | undefined;
  readonly after: string | undefined;
}

export function BlockDocumentEditor(props: {
  readonly value: BlockDocumentWire | null;
  readonly onChange: (value: BlockDocumentWire) => void;
  readonly disabled?: boolean;
}) {
  const editorId = useId();
  const [types, setTypes] = useState<readonly BlockTypeSummary[] | null>(null);
  const [schemas, setSchemas] = useState<Readonly<Record<string, BlockSchemaWire>>>({});
  const [schemaErrors, setSchemaErrors] = useState<ReadonlySet<string>>(new Set());
  const requestedSchemas = useRef(new Set<string>());
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [paletteFor, setPaletteFor] = useState<number | "end" | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [removed, setRemoved] = useState<RemovedBlock | null>(null);
  const [checks, setChecks] = useState<
    Readonly<
      Record<
        string,
        {
          readonly block: BlockNodeWire;
          readonly result: ValidateBlockResultWire | null;
        }
      >
    >
  >({});
  const requests = useRef(new Map<string, symbol>());
  const addButton = useRef<HTMLButtonElement>(null);

  const disabled = props.disabled === true;
  const blocks = props.value?.blocks ?? [];
  const selectedId = blocks.some((block) => block.id === activeId) ? activeId : blocks[0]?.id;
  const deleteIndex = blocks.findIndex((block) => block.id === deleteId);
  const deleting = blocks[deleteIndex];

  useEffect(() => {
    void listBlockTypes()
      .then((result) => setTypes(result.items))
      .catch(() => setCatalogFailed(true));
  }, []);

  useEffect(() => {
    for (const { type } of blocks) {
      if (requestedSchemas.current.has(type)) continue;
      requestedSchemas.current.add(type);
      void getBlockSchema(type)
        .then((schema) => setSchemas((current) => ({ ...current, [type]: schema })))
        .catch(() => setSchemaErrors((current) => new Set(current).add(type)));
    }
  }, [blocks]);

  useEffect(() => {
    if (focusId === null) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`${editorId}-${focusId}-toggle`) ?? addButton.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
      setFocusId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [editorId, focusId]);

  const update = (next: readonly BlockNodeWire[]) =>
    props.onChange({ schema_version: 1, blocks: next });

  function selectBlock(id: string, expand = false) {
    setActiveId(id);
    setFocusId(id);
    if (expand) setExpanded((current) => new Map(current).set(id, true));
  }

  function toggleBlock(id: string) {
    setExpanded((current) => new Map(current).set(id, current.get(id) !== true));
  }

  async function runValidation(block: BlockNodeWire) {
    const request = Symbol();
    requests.current.set(block.id, request);
    let result: ValidateBlockResultWire | null;
    try {
      result = await validateBlock(block.type, block.props);
    } catch {
      result = null;
    }
    if (requests.current.get(block.id) !== request) return;
    setChecks((current) => ({ ...current, [block.id]: { block, result } }));
  }

  function insertBlock(type: string, at: number) {
    const block: BlockNodeWire = {
      id: stableId(),
      type,
      schema_version: 1,
      variant: null,
      props: {},
      children: [],
    };
    update(blocks.toSpliced(at, 0, block));
    selectBlock(block.id, true);
  }

  function deleteBlock() {
    if (deleting === undefined || disabled) return;
    setRemoved({
      block: deleting,
      index: deleteIndex,
      before: blocks[deleteIndex - 1]?.id,
      after: blocks[deleteIndex + 1]?.id,
    });
    setDeleteId(null);
    update(blocks.toSpliced(deleteIndex, 1));
    selectBlock(blocks[deleteIndex + 1]?.id ?? blocks[deleteIndex - 1]?.id ?? "add");
  }

  function restoreBlock() {
    if (removed === null || disabled) return;
    if (blocks.some((block) => block.id === removed.block.id)) {
      setRemoved(null);
      return;
    }
    const after = blocks.findIndex((block) => block.id === removed.after);
    const before = blocks.findIndex((block) => block.id === removed.before);
    const at = after >= 0 ? after : before >= 0 ? before + 1 : removed.index;
    update(blocks.toSpliced(at, 0, removed.block));
    setRemoved(null);
    selectBlock(removed.block.id, true);
  }

  return (
    <div className="pcms-rows pcms-block-editor" data-testid="block-document">
      {blocks.length > 0 || removed !== null ? (
        <div className="pcms-block-editor__toolbar">
          {blocks.length > 0 ? (
            <Button size="sm" aria-haspopup="dialog" onClick={() => setOutlineOpen(true)}>
              {t("blocks.outline_count", { n: blocks.length })}
            </Button>
          ) : null}
          {removed === null ? null : (
            <div className="pcms-block-editor__undo">
              <span role="status">
                {t("blocks.removed", {
                  title: blockTitle(removed.block.type),
                  n: removed.index + 1,
                })}
              </span>
              <Button size="sm" disabled={disabled} onClick={restoreBlock}>
                {t("blocks.undo_delete")}
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {blocks.map((block, index) => {
        const schema = schemas[block.type];
        const isCollapsed = expanded.get(block.id) !== true;
        const baseId = `${editorId}-${block.id}`;
        const title = blockTitle(block.type);
        const summary = summaryOf(block);
        const label = t("blocks.numbered_title", { n: index + 1, title });
        const check = checks[block.id];
        const result =
          check?.block.props === block.props && check.block.variant === block.variant
            ? check.result
            : undefined;
        const problems = result?.issues ?? [];
        return (
          <section
            key={block.id}
            className="pcms-block-card"
            aria-labelledby={`${baseId}-title`}
            data-active={selectedId === block.id}
            onFocus={() => setActiveId(block.id)}
          >
            <div className="pcms-block-card__header">
              <div className="pcms-block-card__heading">
                <h3 id={`${baseId}-title`}>
                  <button
                    type="button"
                    className="pcms-block-card__toggle"
                    id={`${baseId}-toggle`}
                    aria-label={label}
                    aria-expanded={!isCollapsed}
                    aria-controls={`${baseId}-body`}
                    aria-describedby={`${baseId}-summary`}
                    onClick={() => {
                      setActiveId(block.id);
                      toggleBlock(block.id);
                    }}
                  >
                    <span className="pcms-block-card__toggle-line">
                      <span className="pcms-block-card__number">{index + 1}</span>
                      <span className="pcms-block-card__title">{title}</span>
                      <Icon name={isCollapsed ? "chevronRight" : "chevronDown"} />
                    </span>
                    <span className="pcms-block-card__summary" id={`${baseId}-summary`}>
                      {summary}
                    </span>
                  </button>
                </h3>
                {problems.length > 0 ? (
                  <Badge tone="danger">{t("blocks.block_needs_review")}</Badge>
                ) : null}
              </div>
              <div className="pcms-block-card__controls">
                <Tooltip content={t("blocks.insert_after", { block: label })}>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("blocks.insert_after", { block: label })}
                    disabled={disabled}
                    onClick={() => setPaletteFor(index + 1)}
                  >
                    {t("blocks.insert_after_short")}
                  </Button>
                </Tooltip>
                {([-1, 1] as const).map((direction) => {
                  const at = index + direction;
                  const action = t(
                    direction < 0 ? "blocks.move_block_up" : "blocks.move_block_down",
                    { block: label, n: at + 1 },
                  );
                  return (
                    <Tooltip key={direction} content={action}>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={action}
                        disabled={disabled || at < 0 || at >= blocks.length}
                        onClick={() => {
                          update(blocks.toSpliced(index, 1).toSpliced(at, 0, block));
                          selectBlock(block.id);
                        }}
                      >
                        <Icon name={direction < 0 ? "chevronUp" : "chevronDown"} />
                      </Button>
                    </Tooltip>
                  );
                })}
                <Tooltip content={t("blocks.duplicate_block", { block: label })}>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("blocks.duplicate_block", { block: label })}
                    disabled={disabled}
                    onClick={() => {
                      const copy = { ...block, id: stableId(), props: duplicateBlockProps(block) };
                      update(blocks.toSpliced(index + 1, 0, copy));
                      selectBlock(copy.id, true);
                    }}
                  >
                    {t("duplicate")}
                  </Button>
                </Tooltip>
                <Tooltip content={t("blocks.delete_block", { block: label })}>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("blocks.delete_block", { block: label })}
                    disabled={disabled}
                    onClick={() => setDeleteId(block.id)}
                  >
                    <Icon name="delete" />
                  </Button>
                </Tooltip>
              </div>
            </div>
            <div className="pcms-block-card__body" id={`${baseId}-body`} hidden={isCollapsed}>
              {!expanded.has(block.id) ? null : schema === undefined ? (
                <Badge tone={schemaErrors.has(block.type) ? "danger" : "neutral"}>
                  {t(
                    schemaErrors.has(block.type) ? "blocks.schema_failed" : "blocks.schema_loading",
                  )}
                </Badge>
              ) : (
                <>
                  {schema.allowedVariants.length > 0 ? (
                    <Field label={t("blocks.variant")}>
                      <Select
                        value={block.variant ?? ""}
                        disabled={disabled}
                        onChange={(event) =>
                          update(
                            blocks.with(index, { ...block, variant: event.target.value || null }),
                          )
                        }
                      >
                        <option value="">—</option>
                        {schema.allowedVariants.map((variant) => (
                          <option key={variant} value={variant}>
                            {variant}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ) : null}
                  <JsonPropsForm
                    blockType={block.type}
                    schema={schema.propsSchema}
                    value={block.props}
                    references={schema.references}
                    issues={problems}
                    disabled={disabled}
                    onChange={(nextProps) =>
                      update(blocks.with(index, { ...block, props: nextProps }))
                    }
                  />
                  <div className="pcms-actions-row">
                    <Button size="sm" disabled={disabled} onClick={() => void runValidation(block)}>
                      {t("blocks.validate_block")}
                    </Button>
                    <div role="status">
                      {result === null ? (
                        <Badge tone="danger">{t("blocks.validation_failed")}</Badge>
                      ) : null}
                      {result?.ok === true ? (
                        <Badge tone="success">{t("blocks.block_valid")}</Badge>
                      ) : null}
                      {problems
                        .filter((issue) => blockIssueField(issue).length === 0)
                        .map((issue) => (
                          <div
                            key={`${issue.code}-${issue.path}-${issue.message}`}
                            className="pcms-field__error"
                          >
                            {blockIssueText(issue)}
                          </div>
                        ))}
                    </div>
                    {result?.computed?.map((entry, entryIndex) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: computed values can share a label, and have no controls
                      <Badge key={entryIndex} tone="accent">
                        {entry.label}: {entry.value}
                      </Badge>
                    ))}
                  </div>
                  {problems.length > 0 ? (
                    <details className="pcms-block-card__details">
                      <summary>{t("blocks.validation_details")}</summary>
                      <ul>
                        {problems.map((issue) => (
                          <li key={`${issue.code}-${issue.path}-${issue.message}`}>
                            {issue.code} · {issue.path} · {issue.message}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </>
              )}
            </div>
          </section>
        );
      })}
      <div className="pcms-actions-row">
        <Button ref={addButton} size="sm" disabled={disabled} onClick={() => setPaletteFor("end")}>
          {t("blocks.add_block")}
        </Button>
        {blocks.length === 0 ? (
          <span className="pcms-field__hint">{t("blocks.no_blocks")}</span>
        ) : null}
      </div>
      {outlineOpen ? (
        <Dialog open title={t("blocks.outline")} onClose={() => setOutlineOpen(false)}>
          <nav aria-label={t("blocks.outline")}>
            <ol className="pcms-block-editor__outline">
              {blocks.map((block, index) => (
                <li key={block.id}>
                  <button
                    type="button"
                    className="pcms-picker-row"
                    aria-current={selectedId === block.id ? "location" : undefined}
                    onClick={() => {
                      setOutlineOpen(false);
                      selectBlock(block.id, true);
                    }}
                  >
                    <span className="pcms-picker-row__title">
                      {t("blocks.numbered_title", { n: index + 1, title: blockTitle(block.type) })}
                    </span>
                    <span className="pcms-picker-row__meta">{summaryOf(block)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        </Dialog>
      ) : null}
      {paletteFor === null ? null : (
        <BlockPalette
          types={types}
          failed={catalogFailed}
          onClose={() => setPaletteFor(null)}
          onPick={(type) => {
            insertBlock(type, paletteFor === "end" ? blocks.length : paletteFor);
            setPaletteFor(null);
          }}
        />
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog
          open
          title={t("blocks.delete_confirm", {
            block: t("blocks.numbered_title", {
              n: deleteIndex + 1,
              title: blockTitle(deleting.type),
            }),
          })}
          body={
            <>
              <p>{summaryOf(deleting)}</p>
              <p>{t("blocks.delete_effect")}</p>
            </>
          }
          confirmLabel={t("delete")}
          onConfirm={deleteBlock}
          onClose={() => setDeleteId(null)}
        />
      )}
    </div>
  );
}

function BlockPalette(props: {
  readonly types: readonly BlockTypeSummary[] | null;
  readonly failed: boolean;
  readonly onPick: (typeId: string) => void;
  readonly onClose: () => void;
}) {
  const available = new Set(props.types?.map((item) => item.typeId));
  const groups = Object.entries(BLOCK_GROUPS).map(([key, ids]) => ({
    key,
    ids: ids.filter((id) => available.delete(id)),
  }));
  groups.push({ key: "other", ids: [...available].sort() });

  return (
    <Dialog open onClose={props.onClose} title={t("blocks.palette_title")} wide>
      {props.types === null || props.types.length === 0 ? (
        <p role="status">
          {t(
            props.failed
              ? "blocks.palette_failed"
              : props.types === null
                ? "blocks.schema_loading"
                : "blocks.palette_empty",
          )}
        </p>
      ) : null}
      {groups
        .filter(({ ids }) => ids.length > 0)
        .map(({ key, ids }) => (
          <section className="pcms-block-palette__group" key={key}>
            <h3>{t(`blocks.group_${key}`)}</h3>
            <div className="pcms-block-palette">
              {ids.map((type) => (
                <button
                  key={type}
                  type="button"
                  className="pcms-picker-row"
                  onClick={() => props.onPick(type)}
                >
                  <span className="pcms-picker-row__title">{blockTitle(type)}</span>
                  <span className="pcms-picker-row__meta">
                    {t(key === "other" ? "blocks.example_other" : `blocks.example_${type}`)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
    </Dialog>
  );
}
