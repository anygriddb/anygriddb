import type { EngineCatalog, EngineColumn } from "@anygriddb/core";
import { describe, expect, it } from "vitest";
import { viewColumns } from "./view-read.js";

function column(name: string): EngineColumn {
  return {
    id: name,
    name,
    label: name,
    fieldType: "text",
    config: {},
  } as unknown as EngineColumn;
}

const engine = {
  table: { columns: ["nom", "quand", "resp", "client"].map(column) },
} as unknown as EngineCatalog;

describe("viewColumns", () => {
  it("follows the view order and leaves hidden columns out", () => {
    expect(
      viewColumns(engine, {
        fieldOrder: ["client", "nom"],
        hiddenFields: ["resp"],
      }).map((item) => item.name),
    ).toEqual(["client", "nom", "quand"]);
  });

  it("keeps every column without a view", () => {
    expect(viewColumns(engine, null)).toHaveLength(4);
  });
});
