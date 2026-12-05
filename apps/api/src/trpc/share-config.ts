import {
  isFilterGroup,
  REMOVED_FIELD,
  type FilterGroup,
  type ViewConfig,
} from "@anygriddb/core";

/** Display settings a link needs: filter values and internals stay private. */
const DISPLAY_KEYS = [
  "fieldOrder",
  "columnWidths",
  "rowHeight",
  "stackColumn",
  "coverColumn",
  "coverFit",
  "titleColumn",
  "cardFields",
  "startColumn",
  "endColumn",
  "timelineScale",
  "form",
] as const;

const ONE_FIELD_KEYS = [
  "stackColumn",
  "coverColumn",
  "titleColumn",
  "startColumn",
  "endColumn",
] as const;

type Form = NonNullable<ViewConfig["form"]>;

/**
 * A form as a link gives it. A field it does not show keeps its place, as
 * a condition counts only on fields placed before it, under a name that
 * says nothing, and a condition on it keeps neither its test nor its
 * value: the browser knows no such field and leaves the condition out. A
 * condition on a field deleted for good keeps its mark, without its test
 * or value: the browser hides its field, as the server does.
 */
function publicForm(form: Form, shown: ReadonlySet<string>): Form {
  if (!form.fields) return form;
  const masks = new Map<string, string>();
  const nameOf = (column: string): string => {
    if (shown.has(column)) return column;
    const mask = masks.get(column) ?? `hidden_${String(masks.size + 1)}`;
    masks.set(column, mask);
    return mask;
  };
  const masked = (group: FilterGroup): FilterGroup => ({
    ...group,
    conditions: group.conditions.map((node) =>
      isFilterGroup(node)
        ? masked(node)
        : shown.has(node.column)
          ? node
          : {
              column:
                node.column === REMOVED_FIELD
                  ? REMOVED_FIELD
                  : nameOf(node.column),
              op: "is_not_empty" as const,
            },
    ),
  });
  return {
    ...form,
    fields: form.fields.map((field) =>
      shown.has(field.column)
        ? {
            ...field,
            ...(field.showIf ? { showIf: masked(field.showIf) } : {}),
          }
        : { column: nameOf(field.column), hidden: true },
    ),
  };
}

/**
 * A view's settings as a link gives them to anyone who opens it: they name
 * the fields it shows, and no other, since a field's name can say what its
 * values are.
 */
export function publicConfig(
  config: ViewConfig,
  fields: readonly string[],
): Partial<ViewConfig> {
  const shown = new Set(fields);
  const display: Partial<ViewConfig> = Object.fromEntries(
    DISPLAY_KEYS.flatMap((key) =>
      config[key] === undefined ? [] : [[key, config[key]]],
    ),
  );
  for (const key of ONE_FIELD_KEYS) {
    const name = display[key];
    if (name !== undefined && !shown.has(name)) {
      Reflect.deleteProperty(display, key);
    }
  }
  if (display.fieldOrder) {
    display.fieldOrder = display.fieldOrder.filter((name) => shown.has(name));
  }
  if (display.cardFields) {
    display.cardFields = display.cardFields.filter((name) => shown.has(name));
  }
  if (display.columnWidths) {
    display.columnWidths = Object.fromEntries(
      Object.entries(display.columnWidths).filter(([name]) => shown.has(name)),
    );
  }
  if (display.form) display.form = publicForm(display.form, shown);
  return display;
}
