import { describe, expect, it } from "vitest";
import { AppError, type EngineCatalog } from "@anygriddb/core";
import { splitRowFields } from "./split-row-fields.js";

const engine = {
  table: {
    id: "t",
    storage: "native",
    physicalName: "t",
    columns: [
      {
        id: "1",
        name: "title",
        label: "Title",
        fieldType: "text",
        config: {},
      },
      {
        id: "2",
        name: "client",
        label: "Client",
        fieldType: "relation_one_to_many",
        config: {},
        relation: {
          kind: "one_to_many",
          direction: "forward",
          targetTableId: "c",
          fkColumn: "client",
        },
      },
    ],
  },
  tables: new Map(),
  readable: () => true,
} as EngineCatalog;

describe("splitRowFields", () => {
  it("keeps scalars and lifts link ids out of values", () => {
    const id = "00000000-0000-4000-8000-0000000000aa";
    const split = splitRowFields(engine, {
      title: "Order",
      client: [id],
    });
    expect(split.values).toEqual({ title: "Order" });
    expect(split.links).toEqual([{ column: "client", targetIds: [id] }]);
  });

  it("accepts a single link id or a record with id", () => {
    const id = "00000000-0000-4000-8000-0000000000bb";
    expect(splitRowFields(engine, { client: id }).links).toEqual([
      { column: "client", targetIds: [id] },
    ]);
    expect(splitRowFields(engine, { client: { id } }).links).toEqual([
      { column: "client", targetIds: [id] },
    ]);
  });

  it("refuses a computed field left in values", () => {
    const withFormula = {
      ...engine,
      table: {
        ...engine.table,
        columns: [
          ...engine.table.columns,
          {
            id: "3",
            name: "total",
            label: "Total",
            fieldType: "formula" as const,
            config: {},
          },
        ],
      },
    } as EngineCatalog;
    expect(() => splitRowFields(withFormula, { total: "1" })).toThrow(AppError);
    try {
      splitRowFields(withFormula, { total: "1" });
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe("formula_column_is_computed");
    }
  });
});
