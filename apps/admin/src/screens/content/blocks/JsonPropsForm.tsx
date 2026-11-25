// Generic JSON-schema props form (PCMS-ADMIN-T006/T007).
// Covers the JSON-schema subset the v1 first-party block props schemas use.
// Special cases: free-form object slots are RichText ASTs (rendered by the
// rich text editor); reference-declared props get StableId pickers; action-
// shaped objects render the typed ActionEditor. The server schema remains
// the validation authority (client feedback comes from validate_block_props).
import { useState } from "react";
import type {
  BlockNodeWire,
  BlockPropSchema,
  BlockReferenceSpec,
  ValidateBlockResultWire,
} from "../../../api/blocks.js";
import { Button, Field, Icon, Input, Select, Switch, Textarea } from "../../../design/ui.js";
import { t } from "../../../i18n/index.js";
import { stableId } from "../fields/field-utils.js";
import { EntryPickerDialog, MediaPickerDialog } from "../fields/pickers.js";
import { RichTextEditor } from "../fields/richtext.js";
import { ActionEditor, isActionSchema } from "./ActionEditor.js";
import { EntryReferenceLabel, MediaReferenceLabel } from "./reference-labels.js";

const STABLE_ID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";

// Only these standard arrays declare block-local UUIDv7 row identities.
const IDENTIFIED_ROWS = new Map([
  ["gallery", "items"],
  ["video_gallery", "items"],
  ["faq", "items"],
  ["map", "markers"],
  ["timeline", "items"],
  ["documents", "items"],
]);

function rowObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function rowId(value: unknown): string | undefined {
  const { id } = rowObject(value);
  return typeof id === "string" && id !== "" ? id : undefined;
}

export function duplicateBlockProps(block: BlockNodeWire): Record<string, unknown> {
  const field = IDENTIFIED_ROWS.get(block.type);
  if (field === undefined) return block.props;
  const rows = block.props[field];
  if (!Array.isArray(rows)) return block.props;
  return {
    ...block.props,
    [field]: rows.map((row) => ({ ...rowObject(row), id: stableId() })),
  };
}

const RICH_TEXT_STUB = { id: "", type: "object", fields: {} };

type BlockIssue = ValidateBlockResultWire["issues"][number];

export function blockIssueField(issue: BlockIssue): string {
  const path = issue.path.replace(/^props(?=[/.]|$)/, "").replace(/^\.([^/]+)$/, "/$1");
  const missing = issue.message.match(/must have required property '([^']+)'/)?.[1];
  return missing === undefined ? path : `${path}/${pointerSegment(missing)}`;
}

function pointerSegment(key: string): string {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

export function blockIssueText(issue: BlockIssue): string {
  if (issue.message.includes("must have required property")) return t("blocks.error_required");
  if (issue.message.includes("must NOT have fewer than 1 characters"))
    return t("blocks.error_required");
  return t("blocks.error_invalid");
}

function fieldError(
  issues: readonly BlockIssue[],
  pointer: string,
  includeChildren: boolean,
): string | undefined {
  const issue = issues.find((item) => {
    const field = blockIssueField(item);
    return field === pointer || (includeChildren && field.startsWith(`${pointer}/`));
  });
  return issue === undefined ? undefined : blockIssueText(issue);
}

interface PathContext {
  readonly blockType: string;
  readonly issues: readonly BlockIssue[];
  readonly pointer: string;
  readonly references: readonly BlockReferenceSpec[];
  /** Current prop path in reference-spec notation, e.g. "items[].media_id". */
  readonly path: string;
}

function referenceFor(context: PathContext): BlockReferenceSpec | null {
  return context.references.find((reference) => reference.prop === context.path) ?? null;
}

export function JsonPropsForm(props: {
  readonly blockType: string;
  readonly issues: readonly BlockIssue[];
  readonly pointerPrefix?: string;
  readonly hideRowId?: boolean;
  readonly schema: BlockPropSchema;
  readonly value: Record<string, unknown>;
  readonly onChange: (value: Record<string, unknown>) => void;
  readonly references: readonly BlockReferenceSpec[];
  /** Reference-path prefix for nested rendering, "" at the top level. */
  readonly pathPrefix?: string;
  readonly disabled?: boolean;
}) {
  const properties = props.schema.properties ?? {};
  const required = props.schema.required ?? [];
  const prefix = props.pathPrefix ?? "";
  return (
    <>
      {Object.entries(properties)
        .filter(([key]) => key !== "id" || props.hideRowId !== true)
        .map(([key, propSchema]) => (
          <PropField
            key={key}
            name={key}
            schema={propSchema}
            required={required.includes(key)}
            value={props.value[key]}
            {...(props.disabled === true ? { disabled: true } : {})}
            context={{
              blockType: props.blockType,
              issues: props.issues,
              pointer: `${props.pointerPrefix ?? ""}/${pointerSegment(key)}`,
              references: props.references,
              path: `${prefix}${key}`,
            }}
            onChange={(value) => props.onChange({ ...props.value, [key]: value })}
          />
        ))}
    </>
  );
}

function PropField(props: {
  readonly name: string;
  readonly schema: BlockPropSchema;
  readonly required: boolean;
  readonly value: unknown;
  readonly disabled?: boolean;
  readonly context: PathContext;
  readonly onChange: (value: unknown) => void;
}) {
  const schema = props.schema;
  const context = props.context;
  const label = translated(`field_${props.name}`) ?? schema.title ?? humanize(props.name);
  const hint =
    translated(`hint_${context.blockType}_${props.name}`) ?? translated(`hint_${props.name}`);
  const error = fieldError(
    context.issues,
    context.pointer,
    schema.type === "object" && (schema.properties === undefined || isActionSchema(schema)),
  );
  const field = fieldProps(label, props.required, hint, error);

  // Free-form object slots in v1 block props are exactly the RichText ASTs.
  if (schema.type === "object" && schema.properties === undefined) {
    return (
      <Field {...field}>
        <RichTextEditor
          value={props.value}
          onChange={props.onChange}
          {...(props.disabled === true ? { disabled: true } : {})}
          schema={RICH_TEXT_STUB as never}
        />
      </Field>
    );
  }
  if (isActionSchema(schema)) {
    return (
      <Field {...field}>
        <ActionEditor
          value={
            (typeof props.value === "object" && props.value !== null
              ? props.value
              : { type: "none" }) as Record<string, unknown>
          }
          onChange={props.onChange}
          {...(props.disabled === true ? { disabled: true } : {})}
        />
      </Field>
    );
  }
  if (schema.type === "array" && schema.items !== undefined) {
    return (
      <ArrayField
        {...field}
        itemSchema={schema.items}
        value={Array.isArray(props.value) ? (props.value as unknown[]) : []}
        {...(props.disabled === true ? { disabled: true } : {})}
        context={context}
        onChange={props.onChange}
      />
    );
  }
  if (schema.type === "object" && schema.properties !== undefined) {
    return (
      <fieldset className="pcms-fieldset">
        <legend>{label}</legend>
        {hint === undefined ? null : <p className="pcms-field__hint">{hint}</p>}
        {error === undefined ? null : (
          <p className="pcms-field__error" role="alert">
            {error}
          </p>
        )}
        <JsonPropsForm
          schema={schema}
          blockType={context.blockType}
          issues={context.issues}
          pointerPrefix={context.pointer}
          value={
            (typeof props.value === "object" && props.value !== null ? props.value : {}) as Record<
              string,
              unknown
            >
          }
          onChange={props.onChange}
          references={props.context.references}
          pathPrefix={`${props.context.path}.`}
          {...(props.disabled === true ? { disabled: true } : {})}
        />
      </fieldset>
    );
  }
  return (
    <ScalarField
      {...field}
      schema={schema}
      value={props.value}
      {...(props.disabled === true ? { disabled: true } : {})}
      context={props.context}
      onChange={props.onChange}
    />
  );
}

interface ScalarFieldMeta {
  readonly label: string;
  readonly required: boolean;
  readonly hint?: string;
  readonly error?: string;
}

function fieldProps(
  label: string,
  required: boolean,
  hint?: string,
  error?: string,
): ScalarFieldMeta {
  return {
    label,
    required,
    ...(hint === undefined ? {} : { hint }),
    ...(error === undefined ? {} : { error }),
  };
}

function ScalarField(
  props: ScalarFieldMeta & {
    readonly schema: BlockPropSchema;
    readonly value: unknown;
    readonly disabled?: boolean;
    readonly context: PathContext;
    readonly onChange: (value: unknown) => void;
  },
) {
  const schema = props.schema;
  const context = props.context;
  const reference = referenceFor(context);
  const field = fieldProps(props.label, props.required, props.hint, props.error);
  const minimum = schema.minimum;
  const maximum = schema.maximum;

  if (
    context.blockType === "heading" &&
    context.path === "level" &&
    minimum !== undefined &&
    maximum !== undefined
  ) {
    const levels = Array.from({ length: maximum - minimum + 1 }, (_, index) => minimum + index);
    const value = props.value;
    return (
      <Field {...field}>
        <Select
          value={typeof value === "number" ? value : ""}
          disabled={props.disabled}
          aria-required={props.required}
          onChange={(event) =>
            props.onChange(event.target.value === "" ? undefined : Number(event.target.value))
          }
        >
          <option value="">{t("blocks.not_selected")}</option>
          {typeof value === "number" && !levels.includes(value) ? (
            <option value={value} disabled>
              {t("blocks.level_invalid", { n: value })}
            </option>
          ) : null}
          {levels.map((level) => (
            <option value={level} key={level}>
              {t("blocks.level_option", { n: level })}
            </option>
          ))}
        </Select>
      </Field>
    );
  }

  if (schema.enum !== undefined) {
    return (
      <Field {...field}>
        <Select
          value={typeof props.value === "string" ? props.value : ""}
          disabled={props.disabled}
          aria-required={props.required}
          onChange={(event) =>
            props.onChange(event.target.value === "" ? undefined : event.target.value)
          }
        >
          <option value="">{t("blocks.not_selected")}</option>
          {schema.enum.map((option) => (
            <option key={option} value={option}>
              {translated(`option_${option}`) ?? option}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  if (schema.type === "boolean") {
    return (
      <Field {...field}>
        <Switch
          checked={props.value === true}
          label={props.value === true ? t("blocks.switch_yes") : t("blocks.switch_no")}
          onChange={props.onChange}
          {...(props.disabled === true ? { disabled: true } : {})}
        />
      </Field>
    );
  }
  if (reference !== null && reference.kind === "media") {
    return (
      <MediaRefField
        {...field}
        value={props.value}
        {...(props.disabled === true ? { disabled: true } : {})}
        onChange={props.onChange}
      />
    );
  }
  if (
    schema.pattern === STABLE_ID_PATTERN &&
    !context.path.endsWith("_definition_id") &&
    !context.path.endsWith("[].id")
  ) {
    // Definition IDs and row IDs are not entry references.
    return (
      <EntryRefField
        {...field}
        value={props.value}
        {...(props.disabled === true ? { disabled: true } : {})}
        onChange={props.onChange}
      />
    );
  }
  const isNumber = schema.type === "integer" || schema.type === "number";
  const isLongText =
    schema.type === "string" && schema.maxLength !== undefined && schema.maxLength > 1000;
  return (
    <Field {...field}>
      {isLongText ? (
        <Textarea
          value={typeof props.value === "string" ? props.value : ""}
          disabled={props.disabled}
          aria-required={props.required}
          onChange={(event) => props.onChange(event.target.value)}
        />
      ) : (
        <Input
          type={isNumber ? "number" : "text"}
          inputMode={schema.type === "integer" ? "numeric" : isNumber ? "decimal" : undefined}
          min={minimum}
          max={maximum}
          step={schema.type === "number" ? "any" : undefined}
          value={props.value === undefined || props.value === null ? "" : String(props.value)}
          disabled={props.disabled}
          aria-required={props.required}
          onChange={(event) =>
            props.onChange(
              isNumber
                ? event.target.value === ""
                  ? undefined
                  : Number(event.target.value)
                : context.path === "anchor" && event.target.value === ""
                  ? undefined
                  : event.target.value,
            )
          }
        />
      )}
    </Field>
  );
}

function MediaRefField(
  props: ScalarFieldMeta & {
    readonly value: unknown;
    readonly disabled?: boolean;
    readonly onChange: (value: unknown) => void;
  },
) {
  const [open, setOpen] = useState(false);
  const id = typeof props.value === "string" && props.value !== "" ? props.value : null;
  return (
    <Field {...fieldProps(props.label, props.required, props.hint, props.error)}>
      <div className="pcms-ref">
        {id === null ? (
          <span className="pcms-field__hint">{t("blocks.ref_none")}</span>
        ) : (
          <MediaReferenceLabel key={id} id={id} />
        )}
        <Button size="sm" disabled={props.disabled} onClick={() => setOpen(true)}>
          {t(id === null ? "blocks.ref_pick" : "blocks.ref_replace")}
        </Button>
        {id === null ? null : (
          <Button
            size="sm"
            variant="ghost"
            disabled={props.disabled}
            onClick={() => props.onChange(undefined)}
          >
            <Icon name="close" label={t("delete")} />
          </Button>
        )}
      </div>
      {open ? (
        <MediaPickerDialog
          open
          onClose={() => setOpen(false)}
          title={props.label}
          onPick={(mediaId) => {
            setOpen(false);
            props.onChange(mediaId);
          }}
        />
      ) : null}
    </Field>
  );
}

function EntryRefField(
  props: ScalarFieldMeta & {
    readonly value: unknown;
    readonly disabled?: boolean;
    readonly onChange: (value: unknown) => void;
  },
) {
  const [open, setOpen] = useState(false);
  const id = typeof props.value === "string" && props.value !== "" ? props.value : null;
  return (
    <Field {...fieldProps(props.label, props.required, props.hint, props.error)}>
      <div className="pcms-ref">
        {id === null ? (
          <span className="pcms-field__hint">{t("blocks.ref_none")}</span>
        ) : (
          <EntryReferenceLabel key={id} id={id} />
        )}
        <Button size="sm" disabled={props.disabled} onClick={() => setOpen(true)}>
          {t(id === null ? "blocks.ref_pick" : "blocks.ref_replace")}
        </Button>
      </div>
      {open ? (
        <EntryPickerDialog
          open
          onClose={() => setOpen(false)}
          title={props.label}
          onPick={(entryId) => {
            setOpen(false);
            props.onChange(entryId);
          }}
        />
      ) : null}
    </Field>
  );
}

/** Initial value for one row of a scalar-item array (string ids, enums). */
function emptyScalarValue(schema: BlockPropSchema): unknown {
  if (schema.type === "boolean") return false;
  if (schema.type === "integer" || schema.type === "number") return undefined;
  return "";
}

function ArrayField(
  props: ScalarFieldMeta & {
    readonly itemSchema: BlockPropSchema;
    readonly value: readonly unknown[];
    readonly disabled?: boolean;
    readonly context: PathContext;
    readonly onChange: (value: unknown) => void;
  },
) {
  const rows = props.value;
  const hasId = props.itemSchema.properties?.id !== undefined;
  const hideRowId = hasId && IDENTIFIED_ROWS.get(props.context.blockType) === props.context.path;
  const ids = new Set<string>();
  const repeatedIds = new Set<string>();
  if (hideRowId) {
    for (const row of rows) {
      const id = rowId(row);
      if (id === undefined) continue;
      if (ids.has(id)) repeatedIds.add(id);
      ids.add(id);
    }
  }
  const nestedPrefix = `${props.context.path}[].`;
  // Arrays of scalars (field ids, content-type keys, entry ids) are rows of
  // ONE control, not objects with properties — an object form would render no
  // input at all for them.
  const scalarItems = props.itemSchema.type !== "object";

  const update = (next: readonly unknown[]) => props.onChange(next);
  return (
    <fieldset className="pcms-fieldset">
      <legend>
        {props.label} ({rows.length})
      </legend>
      {props.hint === undefined ? null : <p className="pcms-field__hint">{props.hint}</p>}
      {props.error === undefined ? null : (
        <p className="pcms-field__error" role="alert">
          {props.error}
        </p>
      )}
      <div className="pcms-rows">
        {rows.map((row, index) => {
          const id = hideRowId ? rowId(row) : undefined;
          return (
            <fieldset
              key={id !== undefined && !repeatedIds.has(id) ? `id-${id}` : `row-${index}`}
              className="pcms-fieldset"
            >
              <legend>{index + 1}</legend>
              {scalarItems ? (
                <ScalarField
                  schema={props.itemSchema}
                  value={row}
                  {...(props.disabled === true ? { disabled: true } : {})}
                  {...fieldProps(
                    String(index + 1),
                    false,
                    undefined,
                    fieldError(props.context.issues, `${props.context.pointer}/${index}`, true),
                  )}
                  context={{
                    ...props.context,
                    path: `${props.context.path}[]`,
                    pointer: `${props.context.pointer}/${index}`,
                  }}
                  onChange={(value) => update(rows.with(index, value))}
                />
              ) : (
                <JsonPropsForm
                  schema={props.itemSchema}
                  blockType={props.context.blockType}
                  issues={props.context.issues}
                  pointerPrefix={`${props.context.pointer}/${index}`}
                  value={rowObject(row)}
                  hideRowId={hideRowId}
                  onChange={(value) =>
                    update(
                      rows.with(
                        index,
                        hideRowId && id === undefined ? { ...value, id: stableId() } : value,
                      ),
                    )
                  }
                  references={props.context.references}
                  pathPrefix={nestedPrefix}
                  {...(props.disabled === true ? { disabled: true } : {})}
                />
              )}
              <div className="pcms-row__actions">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("blocks.array_move_up", { n: index + 1 })}
                  disabled={props.disabled || index === 0}
                  onClick={() => update(moveItem(rows, index, index - 1))}
                >
                  ↑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("blocks.array_move_down", { n: index + 1 })}
                  disabled={props.disabled || index === rows.length - 1}
                  onClick={() => update(moveItem(rows, index, index + 1))}
                >
                  ↓
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("blocks.array_delete", { n: index + 1 })}
                  disabled={props.disabled}
                  onClick={() => update(rows.toSpliced(index, 1))}
                >
                  <Icon name="close" />
                </Button>
              </div>
            </fieldset>
          );
        })}
      </div>
      <Button
        size="sm"
        disabled={props.disabled}
        onClick={() =>
          update([
            ...rows,
            scalarItems ? emptyScalarValue(props.itemSchema) : hasId ? { id: stableId() } : {},
          ])
        }
      >
        {t("repeater_add")}
      </Button>
    </fieldset>
  );
}

function moveItem<T>(items: readonly T[], from: number, to: number): readonly T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return items;
  next.splice(Math.max(0, Math.min(to, items.length - 1)), 0, moved);
  return next;
}

function translated(name: string): string | undefined {
  const key = `blocks.${name}`;
  const value = t(key);
  return value === `[${key}]` ? undefined : value;
}

function humanize(name: string): string {
  const words = name.split("_").filter((word) => word.length > 0);
  const first = words[0];
  if (first === undefined) return name;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...words.slice(1)].join(" ");
}
