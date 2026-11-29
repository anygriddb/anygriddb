import { cellText, selectOptionNames } from "@anygriddb/core";

/** A field of the table a chart or a pivot table groups by. */
export type GroupedColumn = {
  name: string;
  fieldType: string;
  config: Parameters<typeof selectOptionNames>[0];
};

/** A group's key as text: empty groups read "(vide)". */
export function keyText(value: unknown): string {
  return value === null || value === undefined || value === ""
    ? "(vide)"
    : cellText(value);
}

/**
 * Where a key stands among a single select's options, in their order;
 * past them for a key that is none of them. Any other field has none.
 */
export function optionRank(
  columns: readonly GroupedColumn[],
  name: string | undefined,
): ((key: string) => number) | null {
  const column = columns.find((item) => item.name === name);
  if (column?.fieldType !== "single_select") return null;
  const options = selectOptionNames(column.config);
  return (key) => {
    const at = options.indexOf(key);
    return at === -1 ? options.length : at;
  };
}

/** Keys in the field's own order: a select's options, else naturally. */
export function keyOrder(
  columns: readonly GroupedColumn[],
  name: string | undefined,
) {
  const rank = optionRank(columns, name) ?? (() => 0);
  return (left: string, right: string) =>
    rank(left) - rank(right) ||
    left.localeCompare(right, undefined, { numeric: true });
}
