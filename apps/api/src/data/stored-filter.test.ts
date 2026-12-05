import type { ColumnRow, TableRow } from "@anygriddb/db";
import {
  type FilterGroup,
  normalizeViewConfig,
  REMOVED_FIELD,
} from "@anygriddb/core";
import { describe, expect, it } from "vitest";
import { assembleEngine } from "./engine.js";
import {
  appliedStoredFilter,
  appliedViewFilter,
  assertStoredFilter,
  viewFilterFault,
} from "./stored-filter.js";

const table = {
  id: "t1",
  baseId: "b",
  storage: "native",
  physicalName: "tbl_1",
  sourceId: null,
} as unknown as TableRow;

const column = (
  name: string,
  position: number,
  fieldType: string,
  config: unknown = {},
) =>
  ({
    id: `00000000-0000-4000-8000-00000000000${String(position)}`,
    tableId: table.id,
    name,
    label: name,
    physicalName: name,
    fieldType,
    config,
    position,
    isPrimary: position === 0,
    externalType: null,
  }) as unknown as ColumnRow;

const engine = assembleEngine(
  table.id,
  {
    tables: [table],
    columns: [
      column("title", 0, "text"),
      column("amount", 1, "number"),
      column("status", 2, "single_select", {
        options: [
          { name: "Open", color: "blue" },
          { name: "Done", color: "green" },
        ],
      }),
    ],
    relations: [],
    sources: new Map(),
  },
  () => true,
);
const known = new Set(["title", "amount", "status"]);

const where = (...conditions: FilterGroup["conditions"]): FilterGroup => ({
  conjunction: "and",
  conditions,
});

const refused = expect.objectContaining({ code: "invalid_filter" });

describe("a stored filter, as a read applies it", () => {
  it("is applied when it reads as written, a value still awaited skipped", () => {
    for (const filter of [
      where({ column: "amount", op: "gt", value: "10" }),
      where({ column: "status", op: "is_not", value: "done" }),
      where({ column: "title", op: "is", value: "" }),
    ]) {
      expect(() => {
        assertStoredFilter(engine, filter);
      }).not.toThrow();
      expect(appliedViewFilter(engine, { filter })).toEqual(filter);
      expect(viewFilterFault(engine, { filter }, known)).toBeUndefined();
    }
  });

  it("is refused when a value no longer fits its field, never skipped", () => {
    // A text field made a number, an option renamed: each kept rows out.
    for (const filter of [
      where({ column: "amount", op: "is", value: "no" }),
      where(
        { column: "title", op: "is", value: "Ada" },
        { column: "status", op: "is_not", value: "Secret" },
      ),
    ]) {
      expect(() => {
        assertStoredFilter(engine, filter);
      }).toThrow(refused);
      expect(() => appliedViewFilter(engine, { filter })).toThrow(refused);
      expect(viewFilterFault(engine, { filter }, known)).toBe("changed");
    }
  });

  it("is refused when it names a field the table no longer has", () => {
    for (const column of ["notes", REMOVED_FIELD]) {
      const filter = where({ column, op: "is_empty" });
      expect(() => {
        assertStoredFilter(engine, filter);
      }).toThrow(refused);
      expect(viewFilterFault(engine, { filter }, known)).toBe("gone");
    }
  });

  it("is refused when it no longer reads, unless the view sets it aside", () => {
    const config = normalizeViewConfig({
      filter: {
        conjunction: "and",
        conditions: [{ column: "title", op: "is_like" }],
      },
    });
    expect(() => appliedViewFilter(engine, config)).toThrow(refused);
    expect(() => appliedStoredFilter(engine, config)).toThrow(refused);
    expect(viewFilterFault(engine, config, known)).toBe("unreadable");
    const aside = { ...config, filtersDisabled: true };
    expect(appliedViewFilter(engine, aside)).toBeUndefined();
    expect(viewFilterFault(engine, aside, known)).toBeUndefined();
    // A dashboard's widget counts what the view keeps, aside or not.
    expect(() => appliedStoredFilter(engine, aside)).toThrow(refused);
  });
});
