import {
  decimalSeries,
  isDecimalString,
  isIsoDateTime,
  listText,
  parseDelimited,
  readCellValue,
} from "@anygriddb/core";
import { plural } from "@lingui/core/macro";
import type { Reading } from "../../lib/cell-reading";
import { cellDisplay } from "../../lib/format";
import type { CatalogColumn, Collaborator, RowItem } from "../../lib/types";
import { isComputedField, isLinkField } from "../fields/field-meta";
import type { CellValue } from "../table/table-context";
import type { CopiedCell } from "./copy-buffer";

export function isEditableColumn(column: CatalogColumn): boolean {
  return (
    !isComputedField(column.fieldType) &&
    !isLinkField(column.fieldType) &&
    !column.error &&
    column.access !== "read"
  );
}

/** A link the reader may change: field rules can make it read-only. */
export function isEditableLink(column: CatalogColumn): boolean {
  return Boolean(column.relation) && column.access !== "read";
}

/**
 * What a spreadsheet would run as a formula if a cell began with it, and
 * the apostrophes already in front of it.
 */
const FORMULA_START = /^'*[=+\-@\t\r]/;
/** A cell with an apostrophe in front of such a start. */
const GUARDED = /^'+[=+\-@\t\r]/;
/** A number, signed or not: digits and their separators, never a formula. */
const PLAIN_NUMBER = /^[+-]?\d[\d.,\s]*$/;

/**
 * A cell that would be read as a formula gets an apostrophe in front, so
 * a spreadsheet shows it instead of running it. Numbers stay numbers. A
 * cell that already has one gets another, so pasting it back gives the
 * same text.
 */
function tsvCell(text: string, alone: boolean): string {
  const guarded =
    FORMULA_START.test(text) && !PLAIN_NUMBER.test(text) ? `'${text}` : text;
  // A lone cell is read back whole: only a tab or a line would split it.
  return (alone ? /[\t\n]/ : /[\t\n"]/).test(guarded)
    ? `"${guarded.replace(/"/g, '""')}"`
    : guarded;
}

/** A pasted cell without the apostrophe `tsvCell` put in front of it. */
function unguarded(cell: string): string {
  return GUARDED.test(cell) ? cell.slice(1) : cell;
}

/**
 * Selected cells as tab-separated text, as they are shown. In a block, a
 * cell with a tab, a line, or a quote is quoted; a lone cell only for a
 * tab or a line.
 */
export function toTsv(
  rows: readonly RowItem[],
  columns: readonly CatalogColumn[],
  locale: "fr" | "en",
  people: ReadonlyMap<string, Collaborator>,
): string {
  const alone = rows.length === 1 && columns.length === 1;
  return rows
    .map((row) =>
      columns
        .map((column) => {
          const value = row[column.name as keyof RowItem];
          // A list as an export writes it, which a paste reads back item
          // by item: an option or a name holding a comma stays whole.
          if (column.fieldType === "user" && Array.isArray(value)) {
            return tsvCell(
              listText(
                value.map((id) => people.get(String(id))?.displayName ?? ""),
              ),
              alone,
            );
          }
          if (column.fieldType === "multi_select" && Array.isArray(value)) {
            return tsvCell(listText(value.map(String)), alone);
          }
          if (
            (column.fieldType === "date" || column.fieldType === "datetime") &&
            typeof value === "string"
          ) {
            return tsvCell(value, alone);
          }
          return tsvCell(cellDisplay(value, column, locale, people), alone);
        })
        .join("\t"),
    )
    .join("\n");
}

/** The text a copy writes, and the stored cells kept beside it. */
export function copiedCells(
  rows: readonly RowItem[],
  columns: readonly CatalogColumn[],
  locale: "fr" | "en",
  people: ReadonlyMap<string, Collaborator>,
): { text: string; cells: CopiedCell[][] } {
  return {
    text: toTsv(rows, columns, locale, people),
    cells: rows.map((row) =>
      columns.map((column) => ({
        fieldType: column.fieldType,
        value: row[column.name as keyof RowItem],
      })),
    ),
  };
}

/** Fields whose stored value a cell may show rounded or reshaped. */
const EXACT_FIELDS = new Set([
  "text",
  "long_text",
  "email",
  "url",
  "phone",
  "number",
  "duration",
  "rating",
  "json",
  "boolean",
  "datetime",
]);

/**
 * The value a copied cell gives a field of its own type; undefined when
 * the pasted text is to be read instead.
 */
function exactValue(
  copied: CopiedCell | undefined,
  column: CatalogColumn,
): CellValue | undefined {
  if (copied?.fieldType !== column.fieldType) return undefined;
  if (!EXACT_FIELDS.has(column.fieldType)) return undefined;
  const { value } = copied;
  // An instant finer than this column keeps is read as text, and refused.
  if (
    column.fieldType === "datetime" &&
    typeof value === "string" &&
    !isIsoDateTime(value, column.instantDigits)
  ) {
    return undefined;
  }
  return value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}

/**
 * Parses clipboard text into a matrix. A single cell may contain anything.
 * What `toTsv` guarded comes back as it was in the grid.
 */
export function parseClipboard(text: string): string[][] {
  return clipboardCells(text).map((row) => row.map(unguarded));
}

function clipboardCells(text: string): string[][] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n$/, "");
  if (!normalized.includes("\t") && !normalized.includes("\n")) {
    return [[normalized]];
  }
  try {
    const rows = parseDelimited(`${normalized}\n`, {
      delimiter: "\t",
      maxBytes: 5_000_000,
      maxRows: 5_001,
      maxColumns: 500,
      minRows: 1,
    });
    return rows;
  } catch {
    return normalized.split("\n").map((line) => line.split("\t"));
  }
}

export type PastePlan = {
  updates: Array<{ rowId: string; values: Record<string, CellValue> }>;
  inserts: Array<Record<string, CellValue>>;
  skipped: number;
  /** Values with no cell to land in: past the last field or the last row. */
  unplaced: number;
  /** Of those skipped, the dates that read two ways. */
  ambiguousDates: number;
  /** Of those skipped, the numbers like `1.234` under a decimal comma. */
  ambiguousPoints: number;
};

/**
 * Maps a pasted matrix onto rows and columns starting at the active cell.
 * A single value fills the whole selected range. Cells that do not fit
 * their column type are skipped and counted, and so are values that have
 * no cell to land in. `exact` holds the cells of the copy that wrote this
 * text, if it came from a grid: a field of the same type takes their value.
 */
export function planPaste(input: {
  matrix: string[][];
  rows: readonly RowItem[];
  columns: readonly CatalogColumn[];
  startRow: number;
  startColumn: number;
  range?: { rows: number; columns: number };
  resolveUser: (text: string) => string | undefined;
  exact?: readonly (readonly CopiedCell[])[] | null;
  /** Whether rows past the last one may be added. */
  canInsert?: boolean;
  /** The reader's language and time zone: what the pasted text means. */
  reading?: Reading;
}): PastePlan {
  const { matrix, rows, columns, startRow, startColumn, exact } = input;
  const canInsert = input.canInsert ?? true;
  const single = matrix.length === 1 && matrix[0]?.length === 1;
  const height = single && input.range ? input.range.rows : matrix.length;
  const width =
    single && input.range
      ? input.range.columns
      : Math.max(...matrix.map((line) => line.length));
  const updates = new Map<string, Record<string, CellValue>>();
  const inserts: Array<Record<string, CellValue>> = [];
  let skipped = 0;
  let unplaced = 0;
  let ambiguousDates = 0;
  let ambiguousPoints = 0;
  for (let r = 0; r < height; r += 1) {
    const source = single ? matrix[0] : matrix[r];
    const target = rows[startRow + r];
    if (!target && !canInsert) {
      unplaced += (source ?? []).filter((raw) => raw !== "").length;
      continue;
    }
    const values: Record<string, CellValue> = {};
    for (let c = 0; c < width; c += 1) {
      const column = columns[startColumn + c];
      const raw = single ? (source?.[0] ?? "") : (source?.[c] ?? "");
      if (!column) {
        if (raw !== "") unplaced += 1;
        continue;
      }
      if (!isEditableColumn(column)) {
        if (raw !== "") skipped += 1;
        continue;
      }
      const copied = exactValue(
        single ? exact?.[0]?.[0] : exact?.[r]?.[c],
        column,
      );
      if (copied !== undefined) {
        values[column.name] = copied;
        continue;
      }
      const reading = readCellValue(
        {
          fieldType: column.fieldType,
          config: column.config,
          ...(column.instantDigits
            ? { instantDigits: column.instantDigits }
            : {}),
        },
        raw,
        { resolveUser: input.resolveUser, ...input.reading },
      );
      if ("refused" in reading) {
        skipped += 1;
        if (reading.refused.code === "ambiguous_date") ambiguousDates += 1;
        if (reading.refused.code === "ambiguous_point") ambiguousPoints += 1;
        continue;
      }
      values[column.name] = reading.value;
    }
    if (Object.keys(values).length === 0) continue;
    if (target) {
      updates.set(target.id, { ...(updates.get(target.id) ?? {}), ...values });
    } else {
      inserts.push(values);
    }
  }
  return {
    updates: [...updates.entries()].map(([rowId, values]) => ({
      rowId,
      values,
    })),
    inserts,
    skipped,
    unplaced,
    ambiguousDates,
    ambiguousPoints,
  };
}

/** Values for a fill handle drag: repeats the source, or extends a numeric series. */
export function fillValues(
  source: readonly CellValue[],
  count: number,
): CellValue[] {
  // Exact numbers come as decimal text: they extend exactly (ADR 0023).
  const decimals = source.filter((value): value is string =>
    isDecimalString(value),
  );
  if (source.length >= 2 && decimals.length === source.length) {
    return decimalSeries(
      decimals[decimals.length - 2] ?? "0",
      decimals[decimals.length - 1] ?? "0",
      count,
    );
  }
  const numbers = source.filter(
    (value): value is number => typeof value === "number",
  );
  if (source.length >= 2 && numbers.length === source.length) {
    const step =
      (numbers[numbers.length - 1] ?? 0) - (numbers[numbers.length - 2] ?? 0);
    const last = numbers[numbers.length - 1] ?? 0;
    return Array.from(
      { length: count },
      (_, index) => last + step * (index + 1),
    );
  }
  return Array.from(
    { length: count },
    (_, index) => source[index % Math.max(source.length, 1)] ?? null,
  );
}

/**
 * What a paste could not do, one sentence each: the cells it skipped,
 * the dates and numbers that read two ways, the values it had no place
 * for. Nothing when every value landed.
 */
export function pasteWarnings(plan: PastePlan): string[] {
  const said: string[] = [];
  if (plan.skipped > 0) {
    said.push(
      plural(plan.skipped, {
        one: "# cell skipped: incompatible value or computed field",
        other: "# cells skipped: incompatible value or computed field",
      }),
    );
  }
  if (plan.ambiguousDates > 0) {
    said.push(
      plural(plan.ambiguousDates, {
        one: "# date reads two ways: write it YYYY-MM-DD, or set the field's date format",
        other:
          "# dates read two ways: write them YYYY-MM-DD, or set the field's date format",
      }),
    );
  }
  if (plan.ambiguousPoints > 0) {
    said.push(
      plural(plan.ambiguousPoints, {
        one: "# number reads two ways with a comma for decimals: write it 1234 or 1,234",
        other:
          "# numbers read two ways with a comma for decimals: write them 1234 or 1,234",
      }),
    );
  }
  if (plan.unplaced > 0) {
    said.push(
      plural(plan.unplaced, {
        one: "# pasted value has no place in this view and was not added",
        other: "# pasted values have no place in this view and were not added",
      }),
    );
  }
  return said;
}
