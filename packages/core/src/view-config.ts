import { z } from "zod";
import { AppError } from "./errors";
import { optionColorSchema } from "./field-config";
import {
  andFilters,
  filterColumnNames,
  filterGroupSchema,
  filterInputSchema,
  filterKeeping,
  filterRenaming,
  legacyFilterSchema,
  legacyFiltersToGroup,
  type FilterGroup,
} from "./filter";
import { isIsoDateTime } from "./iso-date";
import { columnNameSchema } from "./names";
import { AGGREGATE_FNS, groupSpecSchema, rowSortSchema } from "./query/read";
import { ceilingOf } from "./limits";

const VIEW_TYPES = [
  "grid",
  "form",
  "kanban",
  "gallery",
  "list",
  "calendar",
  "timeline",
  "map",
] as const;

export type ViewType = (typeof VIEW_TYPES)[number];

export const viewTypeSchema = z.enum(VIEW_TYPES);

const ROW_HEIGHTS = ["short", "medium", "tall", "extra"] as const;

/** Soft product ceilings for view chrome (UI + schema stay in lockstep). */
export const MAX_VIEW_SORTS = ceilingOf("view.sorts");
export const MAX_VIEW_GROUPS = ceilingOf("view.groups");
export const MAX_FROZEN_COLUMNS = ceilingOf("view.frozen_fields");

const columnList = z.array(columnNameSchema).max(200);

const formFieldSchema = z
  .object({
    column: columnNameSchema,
    label: z.string().trim().max(200).optional(),
    description: z.string().trim().max(1_000).optional(),
    required: z.boolean().optional(),
    hidden: z.boolean().optional(),
    showIf: filterGroupSchema.optional(),
  })
  .strict();

/** An instant, as an ISO date and time with its offset. */
const instantSchema = z.string().max(40).refine(isIsoDateTime);

const formConfigSchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().max(4_000).optional(),
    submitLabel: z.string().trim().max(60).optional(),
    successMessage: z.string().trim().max(1_000).optional(),
    redirectUrl: z
      .url({ protocol: /^https$/ })
      .max(2_000)
      .optional(),
    allowAnother: z.boolean().optional(),
    /**
     * When its public link takes answers: from an instant, until another,
     * or both. Without either, always.
     */
    openFrom: instantSchema.optional(),
    openUntil: instantSchema.optional(),
    fields: z.array(formFieldSchema).max(200).optional(),
  })
  .strict();

type FormConfig = z.infer<typeof formConfigSchema>;

/** Where a form's public link stands in its window. */
export type FormWindow = "open" | "not_yet" | "ended";

/**
 * True for a window that ends before it starts, or as it starts: such a
 * form never takes an answer. Nothing of the form is lost to it, and the
 * form's settings say so.
 */
export function formWindowNeverOpens(
  form: Pick<FormConfig, "openFrom" | "openUntil"> | undefined,
): boolean {
  return (
    form?.openFrom !== undefined &&
    form.openUntil !== undefined &&
    Date.parse(form.openFrom) >= Date.parse(form.openUntil)
  );
}

/**
 * Whether a form's public link takes answers at `now`: open from its
 * first instant, that one included, until its last, that one excluded.
 * A window that never opens has ended at any time: its link never says
 * the form opens on a day when it will not.
 */
export function formWindow(
  form: Pick<FormConfig, "openFrom" | "openUntil"> | undefined,
  now: Date = new Date(),
): FormWindow {
  if (formWindowNeverOpens(form)) return "ended";
  const at = now.getTime();
  if (form?.openFrom !== undefined && at < Date.parse(form.openFrom)) {
    return "not_yet";
  }
  if (form?.openUntil !== undefined && at >= Date.parse(form.openUntil)) {
    return "ended";
  }
  return "open";
}

type FormFieldConfig = NonNullable<FormConfig["fields"]>[number];

/**
 * A form's fields once the table's own rules apply: a field the table
 * requires is always on the form, always required, and never behind a
 * condition, wherever the form placed it. A form that lists no fields
 * shows every one it may (`names`).
 */
export function withRequiredFormFields(
  fields: readonly FormFieldConfig[] | undefined,
  names: readonly string[],
  required: readonly string[],
): FormFieldConfig[] {
  const listed: FormFieldConfig[] =
    fields && fields.length > 0
      ? [...fields]
      : names.map((column) => ({ column }));
  if (required.length === 0) return listed;
  const needed = new Set(required);
  const out = listed.map((field) => {
    if (!needed.has(field.column)) return field;
    const next: FormFieldConfig = { ...field, required: true };
    delete next.showIf;
    delete next.hidden;
    return next;
  });
  for (const column of required) {
    if (!out.some((field) => field.column === column)) {
      out.push({ column, required: true });
    }
  }
  return out;
}

const colorRuleSchema = z
  .object({ filter: filterGroupSchema, color: optionColorSchema })
  .strict();

const viewColorSchema = z
  .object({
    mode: z.enum(["none", "select", "rules"]),
    column: columnNameSchema.optional(),
    rules: z.array(colorRuleSchema).max(20).optional(),
  })
  .strict();

const shape = {
  filter: filterGroupSchema,
  filtersDisabled: z.boolean(),
  sort: z.array(rowSortSchema).max(MAX_VIEW_SORTS),
  groupBy: z.array(groupSpecSchema).max(MAX_VIEW_GROUPS),
  search: z.string().trim().min(1).max(200),
  fieldOrder: columnList,
  hiddenFields: columnList,
  columnWidths: z.record(columnNameSchema, z.int().min(40).max(1_200)),
  frozenColumns: z.int().min(0).max(MAX_FROZEN_COLUMNS),
  rowHeight: z.enum(ROW_HEIGHTS),
  aggregations: z.record(columnNameSchema, z.enum(AGGREGATE_FNS)),
  color: viewColorSchema,
  stackColumn: columnNameSchema,
  hideEmptyStacks: z.boolean(),
  coverColumn: columnNameSchema,
  coverFit: z.enum(["cover", "contain"]),
  titleColumn: columnNameSchema,
  cardFields: columnList,
  startColumn: columnNameSchema,
  endColumn: columnNameSchema,
  colorColumn: columnNameSchema,
  timelineScale: z.enum(["day", "week", "month"]),
  /** Kanban stacks shown folded, by option name; "" for rows without one. */
  collapsedStacks: z.array(z.string().max(80)).max(201),
  /** What the view is for, shown above it. */
  description: z.string().trim().min(1).max(1_000),
  /** A map's place field; or two numbers, a latitude and a longitude. */
  placeColumn: columnNameSchema,
  latitudeColumn: columnNameSchema,
  longitudeColumn: columnNameSchema,
  /** A list's link to the same table: the row each row is drawn under. */
  parentColumn: columnNameSchema,
  /** A timeline's link to the same table: the rows each row comes after. */
  dependencyColumn: columnNameSchema,
  form: formConfigSchema,
};

type Shape = typeof shape;

/**
 * The settings that narrow what a view lets out: its rows (`filter`), its
 * fields (`hiddenFields`: a link, a file and a print show only those it
 * does not hide), and a form's own (`form`: the fields it shows and takes,
 * and the time it takes answers). A stored value of one of them that no
 * longer reads is never taken for its absence, which would let more out:
 * it is kept apart, as stored (`unreadable`), and the view lets nothing of
 * it out until someone who may change the view sets it again.
 *
 * Every other setting arranges what those let out, or is the reader's own
 * to replace: an order, widths, sorts, groups, colours (they paint rows,
 * keep none out), a card's fields (a card holds what the view shows), the
 * dates a calendar reads, a search (a reader's own takes its place, and a
 * link applies none). One of those that no longer reads is dropped.
 */
export const NARROWING_KEYS = ["filter", "hiddenFields", "form"] as const;

export type NarrowingKey = (typeof NARROWING_KEYS)[number];

export type ViewConfig = { [K in keyof Shape]?: z.infer<Shape[K]> } & {
  /** Narrowing settings stored in a form no longer read, as stored. */
  unreadable?: Partial<Record<NarrowingKey, unknown>>;
};

/**
 * What a request or a save may send: the stored shape, with a filter's
 * range held to two ends (`filterInputSchema`) wherever a filter narrows.
 */
const inputShape: Shape = {
  ...shape,
  filter: filterInputSchema,
};

const partialShape = Object.fromEntries(
  Object.entries(inputShape).map(([key, value]) => [key, value.optional()]),
) as { [K in keyof Shape]: z.ZodOptional<Shape[K]> };

const nullableShape = Object.fromEntries(
  Object.entries(inputShape).map(([key, value]) => [
    key,
    value.nullable().optional(),
  ]),
) as { [K in keyof Shape]: z.ZodOptional<z.ZodNullable<Shape[K]>> };

export const viewConfigSchema: z.ZodType<ViewConfig> = z
  .object(partialShape)
  .strict();

/**
 * A view's settings as a base's snapshot carries them: as they were
 * stored, with what no longer reads kept apart (`unreadable`), so that a
 * copy lets out no more than the base did.
 */
export const snapshotViewConfigSchema: z.ZodType<ViewConfig> = z
  .object({
    ...(Object.fromEntries(
      Object.entries(shape).map(([key, value]) => [key, value.optional()]),
    ) as { [K in keyof Shape]: z.ZodOptional<Shape[K]> }),
    unreadable: z
      .object({
        filter: z.unknown().optional(),
        hiddenFields: z.unknown().optional(),
        form: z.unknown().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * What a page holds of a view's settings, stored or not (a change not saved
 * yet, a reader's own on a view they may not change), for a view printed as
 * it is shown (ADR 0153). Each part the page sends takes the place of what
 * is stored, whole: a key it leaves out is one it does not hold (no filter,
 * no sort). The page sends the rows' part only when it holds its own, as
 * its own reads do: what it holds of a stored filter leaves out the
 * conditions on fields hidden from its reader.
 */
export const pageSettingsSchema = z
  .object({
    /** The fields shown, in their order, and the footer's figures. */
    layout: z
      .object({
        fieldOrder: shape.fieldOrder,
        hiddenFields: shape.hiddenFields,
        aggregations: shape.aggregations,
      })
      .partial()
      .strict()
      .optional(),
    /** What chooses the rows and orders them. */
    rows: z
      .object({
        filter: inputShape.filter,
        filtersDisabled: shape.filtersDisabled,
        sort: shape.sort,
        groupBy: shape.groupBy,
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict();

export type PageSettings = z.infer<typeof pageSettingsSchema>;

const PAGE_PARTS = {
  layout: ["fieldOrder", "hiddenFields", "aggregations"],
  rows: ["filter", "filtersDisabled", "sort", "groupBy"],
} as const;

/** A view's stored settings, with each part the page holds in its place. */
export function withPageSettings(
  stored: ViewConfig,
  page: PageSettings | undefined,
): ViewConfig {
  let config: ViewConfig = stored;
  for (const part of ["layout", "rows"] as const) {
    const held = page?.[part];
    if (!held) continue;
    const replaced = new Set<string>(PAGE_PARTS[part]);
    // What the page holds is the reader's own: a stored value of it that
    // no longer reads is not what they asked for.
    const unreadable = Object.fromEntries(
      Object.entries(config.unreadable ?? {}).filter(
        ([key]) => !replaced.has(key),
      ),
    );
    config = {
      ...(Object.fromEntries(
        Object.entries(config).filter(
          ([key]) => !replaced.has(key) && key !== "unreadable",
        ),
      ) as ViewConfig),
      ...held,
      ...(Object.keys(unreadable).length > 0 ? { unreadable } : {}),
    };
  }
  return config;
}

/** A partial update: present keys replace, `null` removes. */
export const viewConfigPatchSchema = z.object(nullableShape).strict();

export type ViewConfigPatch = z.infer<typeof viewConfigPatchSchema>;

const legacyFiltersSchema = z.array(legacyFilterSchema).max(50);

const isNarrowing = (key: string): key is NarrowingKey =>
  (NARROWING_KEYS as readonly string[]).includes(key);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Reads a stored view configuration. Keys from before the v2 views
 * (`filters`, `hiddenColumns`, `groupColumn`, `dateColumn`) are mapped to
 * their new names; unknown keys are dropped, and so are invalid values of
 * the settings that arrange a view. An invalid value of a setting that
 * narrows it (`NARROWING_KEYS`) is kept apart in `unreadable`, as stored,
 * and read again each time: a version that reads it takes it back.
 */
export function normalizeViewConfig(
  raw: unknown,
  viewType?: ViewType,
): ViewConfig {
  if (!isRecord(raw)) {
    return {};
  }
  // A value null was never a setting: it says there is none.
  const source: Record<string, unknown> = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== null),
  );
  const unreadable: Partial<Record<NarrowingKey, unknown>> = {};
  const kept = isRecord(source.unreadable) ? source.unreadable : {};
  delete source.unreadable;
  for (const key of NARROWING_KEYS) {
    if (source[key] === undefined && kept[key] !== undefined) {
      source[key] = kept[key];
    }
  }
  const { filters, hiddenColumns, groupColumn, dateColumn } = source;
  delete source.filters;
  delete source.hiddenColumns;
  delete source.groupColumn;
  delete source.dateColumn;
  if (filters !== undefined) {
    const legacy = legacyFiltersSchema.safeParse(filters);
    const current =
      source.filter === undefined
        ? undefined
        : filterGroupSchema.safeParse(source.filter);
    if (!legacy.success) {
      unreadable.filter = source.filter ?? filters;
      delete source.filter;
    } else if (current === undefined || current.success) {
      const merged = andFilters(
        current?.data,
        legacy.data.length > 0 ? legacyFiltersToGroup(legacy.data) : undefined,
      );
      if (merged) source.filter = merged;
    }
  }
  if (hiddenColumns !== undefined && source.hiddenFields === undefined) {
    source.hiddenFields = hiddenColumns;
  }
  const group = columnNameSchema.safeParse(groupColumn);
  if (group.success && source.stackColumn === undefined) {
    source.stackColumn = group.data;
    if (viewType === "grid" && source.groupBy === undefined) {
      source.groupBy = [{ column: group.data, direction: "asc" }];
    }
  }
  const date = columnNameSchema.safeParse(dateColumn);
  if (date.success && source.startColumn === undefined) {
    source.startColumn = date.data;
  }
  const config: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(shape)) {
    if (source[key] === undefined) {
      continue;
    }
    const parsed = (schema as z.ZodType).safeParse(source[key]);
    if (parsed.success) {
      config[key] = parsed.data;
    } else if (isNarrowing(key)) {
      unreadable[key] = source[key];
    }
  }
  if (Object.keys(unreadable).length > 0) config.unreadable = unreadable;
  return config;
}

/**
 * The narrowing settings a stored configuration no longer reads: a view
 * lets nothing of them out until they are set again.
 */
export function unreadableKeys(config: ViewConfig): NarrowingKey[] {
  return NARROWING_KEYS.filter((key) => key in (config.unreadable ?? {}));
}

/**
 * `next`, still holding what `stored` kept apart of a narrowing setting
 * that no longer reads, unless the save named that setting (`named`):
 * leaving a setting out of a whole configuration does not remove one that
 * the person saving could not see.
 */
export function keepUnreadable(
  stored: ViewConfig,
  next: ViewConfig,
  named: Iterable<string>,
): ViewConfig {
  const set = new Set(named);
  const unreadable = { ...next.unreadable };
  for (const key of unreadableKeys(stored)) {
    if (!set.has(key) && next[key] === undefined) {
      unreadable[key] = stored.unreadable?.[key];
    }
  }
  const out: ViewConfig = { ...next };
  delete out.unreadable;
  if (Object.keys(unreadable).length > 0) out.unreadable = unreadable;
  return out;
}

export function applyViewConfigPatch(
  current: ViewConfig,
  patch: ViewConfigPatch,
): ViewConfig {
  const next: Record<string, unknown> = { ...current };
  // The patch type is cast from the schema; `null` removes a key.
  for (const [key, value] of Object.entries(patch) as Array<
    [string, unknown]
  >) {
    if (value === undefined) {
      continue;
    }
    if (value === null) {
      Reflect.deleteProperty(next, key);
    } else {
      next[key] = value;
    }
    // A setting set or removed is no longer one that does not read.
    const kept = next.unreadable as ViewConfig["unreadable"];
    if (isNarrowing(key) && kept?.[key] !== undefined) {
      const unreadable = Object.fromEntries(
        Object.entries(kept).filter(([name]) => name !== key),
      );
      if (Object.keys(unreadable).length > 0) next.unreadable = unreadable;
      else Reflect.deleteProperty(next, "unreadable");
    }
  }
  return next;
}

/**
 * The filter a view's settings store, refused (`invalid_filter`) when it
 * no longer reads: never read as no filter, which would keep no row out.
 */
export function storedFilter(config: ViewConfig): FilterGroup | undefined {
  if (config.unreadable?.filter !== undefined) {
    throw new AppError("invalid_filter");
  }
  return config.filter;
}

/** Filter a view applies, honouring `filtersDisabled`. */
export function viewFilter(config: ViewConfig): FilterGroup | undefined {
  return config.filtersDisabled ? undefined : storedFilter(config);
}

/**
 * What a condition names once its field is deleted for good: a name no
 * field can take (`ag_`), so that a field made later under the old name
 * never takes the condition up. The condition keeps its place: the filter
 * goes on keeping rows out until it is saved without it, and keeps every
 * row out meanwhile, as a field it cannot read does.
 */
export const REMOVED_FIELD = "ag_removed";

/** Whether a filter names a field outside `known`, at any depth. */
export function filterNamesGone(
  filter: FilterGroup | undefined,
  known: ReadonlySet<string>,
): boolean {
  return filter !== undefined
    ? filterColumnNames(filter).some((name) => !known.has(name))
    : false;
}

/** Column names a view config references, for validating against the catalog. */
export function viewConfigColumns(config: ViewConfig): string[] {
  const names = new Set<string>();
  const add = (name: string | undefined): void => {
    if (name) names.add(name);
  };
  const addFilter = (group: FilterGroup | undefined): void => {
    for (const node of group?.conditions ?? []) {
      if ("conjunction" in node) {
        addFilter(node);
      } else {
        names.add(node.column);
      }
    }
  };
  addFilter(config.filter);
  for (const sort of config.sort ?? []) add(sort.column);
  for (const group of config.groupBy ?? []) add(group.column);
  for (const rule of config.color?.rules ?? []) addFilter(rule.filter);
  add(config.color?.column);
  for (const name of [
    config.stackColumn,
    config.coverColumn,
    config.titleColumn,
    config.startColumn,
    config.endColumn,
    config.colorColumn,
    config.placeColumn,
    config.latitudeColumn,
    config.longitudeColumn,
    config.parentColumn,
    config.dependencyColumn,
  ]) {
    add(name);
  }
  for (const name of config.cardFields ?? []) add(name);
  for (const field of config.form?.fields ?? []) {
    add(field.column);
    addFilter(field.showIf);
  }
  return [...names];
}

function stripFilter(
  group: FilterGroup | undefined,
  name: string,
): FilterGroup | undefined {
  return group && filterKeeping(group, (column) => column !== name);
}

/** Removes every reference to a deleted column from a view configuration. */
export function stripColumnFromConfig(
  config: ViewConfig,
  name: string,
): ViewConfig {
  const next: ViewConfig = { ...config };
  next.filter = stripFilter(config.filter, name);
  if (next.filter && next.filter.conditions.length === 0) delete next.filter;
  // A group that holds one group alone reads as that group.
  const only =
    next.filter?.conditions.length === 1 && next.filter.conditions[0];
  if (only && "conjunction" in only) next.filter = only;
  if (config.sort)
    next.sort = config.sort.filter((sort) => sort.column !== name);
  if (config.groupBy)
    next.groupBy = config.groupBy.filter((group) => group.column !== name);
  if (config.fieldOrder)
    next.fieldOrder = config.fieldOrder.filter((item) => item !== name);
  if (config.hiddenFields)
    next.hiddenFields = config.hiddenFields.filter((item) => item !== name);
  if (config.cardFields)
    next.cardFields = config.cardFields.filter((item) => item !== name);
  if (config.columnWidths) {
    next.columnWidths = Object.fromEntries(
      Object.entries(config.columnWidths).filter(([key]) => key !== name),
    );
  }
  if (config.aggregations) {
    next.aggregations = Object.fromEntries(
      Object.entries(config.aggregations).filter(([key]) => key !== name),
    );
  }
  if (config.color) {
    next.color = {
      ...config.color,
      ...(config.color.column === name
        ? { column: undefined, mode: "none" as const }
        : {}),
      rules: config.color.rules
        ?.map((rule) => ({ ...rule, filter: stripFilter(rule.filter, name) }))
        .filter(
          (rule): rule is { filter: FilterGroup; color: typeof rule.color } =>
            Boolean(rule.filter?.conditions.length),
        ),
    };
  }
  for (const key of [
    "stackColumn",
    "coverColumn",
    "titleColumn",
    "startColumn",
    "endColumn",
    "colorColumn",
    "placeColumn",
    "latitudeColumn",
    "longitudeColumn",
    "parentColumn",
    "dependencyColumn",
  ] as const) {
    if (next[key] === name) Reflect.deleteProperty(next, key);
  }
  if (config.form?.fields) {
    next.form = {
      ...config.form,
      fields: config.form.fields
        .filter((field) => field.column !== name)
        .map((field) => ({
          ...field,
          // A condition on a field deleted for good stays: it hides its
          // field until it is set again (`visibleFormFields`).
          showIf:
            name === REMOVED_FIELD
              ? field.showIf
              : stripFilter(field.showIf, name),
        })),
    };
  }
  return normalizeViewConfig(next);
}

/**
 * A view's settings once a field is deleted for good: every reference to
 * it goes, but a condition of its filter, or of a form field's showing,
 * names `REMOVED_FIELD` in its place. Dropped, it would keep fewer rows
 * out (an "and" without it lets through what it held back), or show a
 * form field its author meant only for some answers.
 */
export function forgetColumnInConfig(
  config: ViewConfig,
  name: string,
): ViewConfig {
  const { filter, ...rest } = config;
  const fields = rest.form?.fields;
  const marked: ViewConfig =
    rest.form && fields
      ? {
          ...rest,
          form: {
            ...rest.form,
            fields: fields.map((field) =>
              field.showIf
                ? {
                    ...field,
                    showIf: filterRenaming(field.showIf, name, REMOVED_FIELD),
                  }
                : field,
            ),
          },
        }
      : rest;
  const next = stripColumnFromConfig(marked, name);
  return filter
    ? { ...next, filter: filterRenaming(filter, name, REMOVED_FIELD) }
    : next;
}

/**
 * Drops references to columns a view can no longer see, such as fields
 * in the trash. The stored config keeps them, so a restored field comes
 * back in its views.
 */
export function pruneViewConfig(
  config: ViewConfig,
  known: ReadonlySet<string>,
): ViewConfig {
  let next = config;
  for (const name of namedFields(config)) {
    if (!known.has(name)) next = stripColumnFromConfig(next, name);
  }
  return next;
}

/**
 * A view's settings as a read applies them: what names a field outside
 * `known` (in the trash, deleted) is left out, but its filter stays whole.
 * Without its conditions on such a field it would keep fewer rows out;
 * whole, a read finds the field missing and refuses the filter.
 */
export function viewConfigToRead(
  config: ViewConfig,
  known: ReadonlySet<string>,
): ViewConfig {
  const { filter, ...rest } = config;
  const next = pruneViewConfig(rest, known);
  return filter ? { ...next, filter } : next;
}

/**
 * A view's settings as a reader is told of them: without what names a
 * field outside `known` or one in `hidden`, and with the narrowing settings
 * it cannot apply as stored (`unreadable`): those that no longer read, and
 * a filter that names a field gone (in the trash, deleted). A view lets
 * nothing of those out until they are set again.
 */
export function viewConfigShown(
  config: ViewConfig,
  known: ReadonlySet<string> | undefined,
  hidden: ReadonlySet<string>,
): Omit<ViewConfig, "unreadable"> & { unreadable?: NarrowingKey[] } {
  const keys = unreadableKeys(config);
  if (
    known &&
    !keys.includes("filter") &&
    filterNamesGone(config.filter, known)
  )
    keys.unshift("filter");
  const shown = viewConfigForReader(
    known ? pruneViewConfig(config, known) : config,
    hidden,
  );
  const { unreadable: _kept, ...rest } = shown;
  return keys.length > 0 ? { ...rest, unreadable: keys } : rest;
}

/** Every field a view's settings name, those of display included. */
function namedFields(config: ViewConfig): Set<string> {
  return new Set([
    ...viewConfigColumns(config),
    ...(config.fieldOrder ?? []),
    ...(config.hiddenFields ?? []),
    ...Object.keys(config.columnWidths ?? {}),
    ...Object.keys(config.aggregations ?? {}),
  ]);
}

/**
 * A view's settings as a reader with field rules reads them: nothing of a
 * field hidden from them, neither its name nor a value a condition holds.
 * The stored settings keep all of it, and `keepUnseenParts` puts it back
 * when that reader saves the view.
 */
export function viewConfigForReader(
  config: ViewConfig,
  hidden: ReadonlySet<string>,
): ViewConfig {
  if (hidden.size === 0) return config;
  const known = new Set(
    [...namedFields(config)].filter((name) => !hidden.has(name)),
  );
  const next = { ...pruneViewConfig(config, known) };
  // A folded stack is named by a value of the field it stacks by.
  if (config.stackColumn && hidden.has(config.stackColumn)) {
    delete next.collapsedStacks;
  }
  return next;
}

/**
 * The filter to store when someone changed one that also held conditions
 * on fields they did not see: theirs, with each of those conditions where
 * it applied. A group that mixes both comes back whole while they left
 * what they saw of it, and with its unseen conditions alone if not.
 */
function keptUnseenFilter(
  stored: FilterGroup | undefined,
  next: FilterGroup | undefined,
  unseen: ReadonlySet<string>,
): FilterGroup | undefined {
  if (!stored) return next;
  const mentions = (node: FilterGroup["conditions"][number]) =>
    "conjunction" in node
      ? filterColumnNames(node).some((name) => unseen.has(name))
      : unseen.has(node.column);
  if (!stored.conditions.some(mentions)) return next;
  const visible = (name: string) => !unseen.has(name);
  const own = next?.conditions.length ? next : undefined;
  const conditions: FilterGroup["conditions"] =
    own === undefined
      ? []
      : own.conjunction === stored.conjunction
        ? [...own.conditions]
        : [own];
  for (const node of stored.conditions.filter(mentions)) {
    if (!("conjunction" in node)) {
      conditions.push(node);
      continue;
    }
    const seen = JSON.stringify(filterKeeping(node, visible));
    const at = conditions.findIndex((item) => JSON.stringify(item) === seen);
    if (at >= 0) conditions[at] = node;
    else conditions.push(filterKeeping(node, (name) => unseen.has(name)));
  }
  const merged = filterGroupSchema.safeParse({
    conjunction: stored.conjunction,
    conditions,
  });
  if (!merged.success) throw new AppError("invalid_view");
  return merged.data;
}

/**
 * The colours to store when someone changed them: a rule wholly on an
 * unseen field stays in its place, a rule that also reads one comes back
 * whole while they left what they saw of it, and a colour by an unseen
 * field stays until they choose another.
 */
function keptUnseenColor(
  stored: NonNullable<ViewConfig["color"]>,
  next: ViewConfig["color"],
  unseen: ReadonlySet<string>,
): ViewConfig["color"] {
  const visible = (name: string) => !unseen.has(name);
  const byUnseen = stored.column !== undefined && unseen.has(stored.column);
  const named = (stored.rules ?? []).some(
    (rule) => !filterColumnNames(rule.filter).every(visible),
  );
  if (!byUnseen && !named) return next;
  const rules = [...(next?.rules ?? [])];
  (stored.rules ?? []).forEach((rule, index) => {
    if (filterColumnNames(rule.filter).every(visible)) return;
    const seen = { ...rule, filter: filterKeeping(rule.filter, visible) };
    if (seen.filter.conditions.length === 0) {
      rules.splice(Math.min(index, rules.length), 0, rule);
      return;
    }
    const text = JSON.stringify(seen);
    const at = rules.findIndex((item) => JSON.stringify(item) === text);
    if (at >= 0) rules[at] = rule;
  });
  const untouched = !next || (next.mode === "none" && !next.column);
  const color = {
    ...(next ?? { mode: stored.mode }),
    ...(byUnseen && untouched
      ? { mode: stored.mode, column: stored.column }
      : {}),
    ...(rules.length > 0 ? { rules } : {}),
  };
  if (!byUnseen && untouched && rules.length > 0) color.mode = stored.mode;
  const parsed = viewColorSchema.safeParse(color);
  if (!parsed.success) throw new AppError("invalid_view");
  return parsed.data;
}

/**
 * What to store when someone saves `sent`, having seen the view without
 * the fields in `unseen`. A setting they left as they saw it stays as
 * stored; one they changed takes their change and keeps its part on those
 * fields: a field restored from the trash comes back where it was, sorted,
 * coloured, and asked as before, and a field hidden from them is neither
 * read nor lost. A hidden field they name themselves counts for nothing:
 * they can neither read nor change what a view says of it.
 *
 * A filter keeps its conditions on hidden fields, not on fields in the
 * trash: while its field is there, a view whose filter names it shows no
 * row and says why, so a filter saved meanwhile is the one its editor
 * chose, without that field.
 */
export function keepUnseenParts(
  stored: ViewConfig,
  sent: ViewConfig,
  unseen: {
    /** The fields the saver's field rules hide from them. */
    hidden: ReadonlySet<string>;
    /** The fields in the trash, which a view leaves out meanwhile. */
    trashed: ReadonlySet<string>;
  },
  /** The settings saved; "all" when the whole configuration was. */
  keys: Iterable<string> | "all",
): ViewConfig {
  const { hidden, trashed } = unseen;
  if (hidden.size === 0 && trashed.size === 0) return sent;
  const clean = viewConfigForReader(sent, hidden);
  const saw = viewConfigForReader(stored, hidden);
  const saved = new Set(keys === "all" ? Object.keys(shape) : keys);
  const kept: Record<string, unknown> = { ...clean };
  const changed: string[] = [];
  for (const key of Object.keys(shape) as Array<keyof ViewConfig>) {
    if (
      saved.has(key) &&
      JSON.stringify(clean[key]) !== JSON.stringify(saw[key])
    ) {
      changed.push(key);
    } else if (stored[key] === undefined) {
      Reflect.deleteProperty(kept, key);
    } else {
      kept[key] = stored[key];
    }
  }
  const out = keepPartsOn(
    stored,
    kept,
    new Set([...hidden, ...trashed]),
    changed.filter((key) => key !== "filter"),
  );
  if (changed.includes("filter")) {
    const filter = keptUnseenFilter(
      stored.filter &&
        filterKeeping(stored.filter, (name) => !trashed.has(name)),
      clean.filter,
      hidden,
    );
    if (filter) out.filter = filter;
    else delete out.filter;
  }
  return out;
}

/**
 * Puts back, in `next`, what `stored` said of the fields in `unseen`, for
 * the settings in `keys`: lists keep the place each field had, after the
 * item it followed; widths and footer aggregates keep their entries; a
 * colour rule and a form field's condition keep their conditions on those
 * fields. A setting that names one field (the stack, the cover…) is what
 * the person chose.
 */
function keepPartsOn(
  stored: ViewConfig,
  next: ViewConfig,
  unseen: ReadonlySet<string>,
  keys: readonly string[],
): ViewConfig {
  const kept: ViewConfig = { ...next };
  const lists = {
    fieldOrder: columnList,
    hiddenFields: columnList,
    cardFields: columnList,
  } as const;
  for (const key of keys) {
    if (
      key === "fieldOrder" ||
      key === "hiddenFields" ||
      key === "cardFields"
    ) {
      const list = reinsert(
        stored[key] ?? [],
        kept[key] ?? [],
        (name) => unseen.has(name),
        (left, right) => left === right,
      );
      setChecked(kept, key, list, lists[key]);
    } else if (key === "sort" || key === "groupBy") {
      const list = reinsert<{ column: string }>(
        stored[key] ?? [],
        kept[key] ?? [],
        (item) => unseen.has(item.column),
        (left, right) => left.column === right.column,
      );
      setChecked(kept, key, list, shape[key]);
    } else if (key === "columnWidths" || key === "aggregations") {
      const entries = Object.entries(stored[key] ?? {}).filter(
        ([name]) => unseen.has(name) && !(name in (kept[key] ?? {})),
      );
      if (entries.length > 0) {
        setChecked(
          kept,
          key,
          { ...Object.fromEntries(entries), ...kept[key] },
          shape[key],
        );
      }
    } else if (key === "color" && stored.color) {
      const color = keptUnseenColor(stored.color, kept.color, unseen);
      if (color) kept.color = color;
      else delete kept.color;
    } else if (key === "form" && kept.form) {
      const before = new Map(
        (stored.form?.fields ?? []).map((field) => [field.column, field]),
      );
      const fields = reinsert(
        stored.form?.fields ?? [],
        kept.form.fields ?? [],
        (field) => unseen.has(field.column),
        (left, right) => left.column === right.column,
      ).map((field) => {
        const showIf = before.get(field.column)?.showIf;
        if (unseen.has(field.column) || !showIf) return field;
        const merged = keptUnseenFilter(showIf, field.showIf, unseen);
        return merged ? { ...field, showIf: merged } : field;
      });
      setChecked(kept, "form", { ...kept.form, fields }, formConfigSchema);
    }
  }
  return kept;
}

/** Sets a key to a value only if the value is still a valid setting. */
function setChecked(
  config: ViewConfig,
  key: keyof ViewConfig,
  value: unknown,
  schema: z.ZodType,
): void {
  if (Array.isArray(value) && value.length === 0) return;
  const parsed = schema.safeParse(value);
  if (parsed.success) {
    (config as Record<string, unknown>)[key] = parsed.data;
  }
}

/**
 * `next`, with the items of `stored` that `keep` picks and `next` lacks,
 * each after the nearest item it followed that `next` still has.
 */
function reinsert<T>(
  stored: readonly T[],
  next: readonly T[],
  keep: (item: T) => boolean,
  same: (left: T, right: T) => boolean,
): T[] {
  const result = [...next];
  stored.forEach((item, index) => {
    if (!keep(item) || result.some((other) => same(other, item))) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before -= 1) {
      const previous = stored[before];
      const found =
        previous === undefined
          ? -1
          : result.findIndex((other) => same(other, previous));
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    result.splice(at, 0, item);
  });
  return result;
}
