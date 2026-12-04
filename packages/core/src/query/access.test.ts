import { describe, expect, it } from "vitest";
import type { FilterGroup } from "../filter";
import { parseFormula } from "../formula";
import type { EngineAccess, EngineCatalog, EngineTable } from "./engine";
import {
  CLIENTS_ID,
  ORDERS_ID,
  SECRET_ID,
  catalogFor,
  orders,
} from "./fixtures.test-helpers";
import {
  buildAggregates,
  buildCountRows,
  buildGroupCounts,
  buildReadRows,
  rowHidden,
} from "./read";

function withAccess(access: Partial<EngineAccess>): EngineCatalog {
  return {
    ...catalogFor(),
    access: {
      hidden: () => false,
      readOnly: () => false,
      rowFilter: () => undefined,
      ...access,
    },
  };
}

function rule(column: string, op: string, value: unknown): FilterGroup {
  return {
    conjunction: "and",
    conditions: [{ column, op, value } as FilterGroup["conditions"][number]],
  };
}

/** Every `$n` in the text is bound, and every bound value is used. */
function expectBound(sql: { text: string; values: readonly unknown[] }): void {
  const used = new Set(
    [...sql.text.matchAll(/\$(\d+)/g)].map((match) => Number(match[1])),
  );
  expect([...used].sort((a, b) => a - b)).toEqual(
    sql.values.map((_, index) => index + 1),
  );
}

describe("field access", () => {
  it("compiles a hidden field to empty in the page, formulas, filters, and sorts", () => {
    const catalog = withAccess({
      hidden: (tableId, column) => tableId === ORDERS_ID && column === "price",
    });
    const sql = buildReadRows(catalog, {
      limit: 10,
      filter: rule("price", "gt", 100),
      sort: [{ column: "price", direction: "desc" }],
      search: "42",
    });
    expect(sql.text).not.toContain(`r."price"`);
    expect(sql.text).toContain(`null::numeric as "price"`);
    // The formula over the hidden price cannot reveal it either.
    expect(sql.text).toContain(`(null::numeric * r."qty") as "total"`);
    expectBound(sql);
  });

  it("hides a linked table's field from lookups and link labels", () => {
    const catalog = withAccess({
      hidden: (tableId, column) =>
        tableId === CLIENTS_ID && (column === "city" || column === "name"),
    });
    const sql = buildReadRows(catalog, { limit: 10 });
    expect(sql.text).not.toMatch(/t\d+\."city"/);
    expect(sql.text).not.toMatch(/t\d+\."name"/);
    expectBound(sql);
  });

  it("hides a link field itself", () => {
    const catalog = withAccess({
      hidden: (tableId, column) => tableId === ORDERS_ID && column === "codes",
    });
    const sql = buildReadRows(catalog, { limit: 10, fields: ["codes"] });
    expect(sql.text).toContain(`'[]'::jsonb as "codes"`);
    expectBound(sql);
  });

  it("drops the bound values of a hidden field", () => {
    const catalog = withAccess({
      hidden: (tableId, column) =>
        tableId === ORDERS_ID && column === "created",
    });
    const sql = buildReadRows(catalog, {
      limit: 10,
      timeZone: "Europe/Paris",
    });
    expectBound(sql);
  });

  it("blanks a rollup of a hidden field, and still counts the links", () => {
    const base = withAccess({
      hidden: (tableId, column) => tableId === SECRET_ID && column === "code",
    });
    const catalog: EngineCatalog = {
      ...base,
      readable: () => true,
      table: {
        ...base.table,
        columns: [
          ...base.table.columns,
          {
            id: "o20",
            name: "code_filled",
            label: "Codes filled",
            fieldType: "rollup",
            config: { relation: "codes", target: "code", fn: "counta" },
          },
        ],
      },
    };
    const sql = buildReadRows(catalog, {
      limit: 10,
      fields: ["code_count", "code_filled"],
    });
    // Not a total of nothing: the reader may not see what it would add.
    expect(sql.text).toContain(`null::numeric as "code_filled"`);
    expect(sql.text).toMatch(
      /count\(\*\)::numeric from [^)]*\) as "code_count"/,
    );
    expect(sql.text).not.toMatch(/t\d+\."code"/);
    expectBound(sql);
  });
});

describe("a field shown on some rows", () => {
  it("compiles it to its value on those rows and empty on the others, wherever it is read", () => {
    const open = rule("status", "is", "Open");
    const catalog = withAccess({
      shownOn: (tableId, column) =>
        tableId === ORDERS_ID && column === "price" ? open : undefined,
    });
    const sql = buildReadRows(catalog, {
      limit: 10,
      filter: rule("price", "gt", 100),
      sort: [{ column: "price", direction: "desc" }],
      search: "42",
    });
    const masked = sql.text.match(/then r\."price" else null::numeric end/g);
    // Read masked where the table is read; the filter, the sort and the
    // search read what that gave, and nothing reads it otherwise.
    expect(masked?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(sql.text.match(/r\."price"/g)?.length).toBe(masked?.length);
    expect(sql.text).toContain(
      `case when r."id" in (select q."id" from (select r."id", r."status" as "status" from "t_orders" r) q where`,
    );
    expectBound(sql);
  });

  it("tells each row the fields it hides, as `ag_hidden`", () => {
    const sql = buildReadRows(
      withAccess({
        shownOn: (tableId, column) =>
          tableId === ORDERS_ID && column === "price"
            ? rule("status", "is", "Open")
            : undefined,
      }),
      { limit: 10 },
    );
    expect(sql.text).toContain(`then null else 1 end) as "ag_h`);
    expect(sql.text).toContain(`as "ag_hidden"`);
    expectBound(sql);
    const plain = buildReadRows(withAccess({}), { limit: 10 });
    expect(plain.text).not.toContain("ag_hidden");
  });

  it("reads a row's hidden fields, and nothing else as hidden", () => {
    const row = { price: null, ag_hidden: { price: "hidden" } };
    expect(rowHidden(row, "price")).toBe(true);
    expect(rowHidden(row, "qty")).toBe(false);
    expect(rowHidden({ price: null }, "price")).toBe(false);
    expect(rowHidden({ ag_hidden: { price: null } }, "price")).toBe(false);
  });

  it("leaves a field shown on every row read as it is", () => {
    const sql = buildReadRows(withAccess({ shownOn: () => undefined }), {
      limit: 10,
    });
    expect(sql.text).not.toContain("case when r.");
  });
});

describe("a client's value read past its field's read", () => {
  /** What the derived table reads as its column `ag_<kind><n>`, whole. */
  const itemOf = (text: string, kind: "n" | "d"): string | undefined => {
    const alias = new RegExp(` as "ag_${kind}\\d+"`).exec(text);
    if (!alias) return undefined;
    const end = alias.index;
    if (text[end - 1] !== ")") {
      return text.slice(text.lastIndexOf(" ", end - 1) + 1, end);
    }
    let depth = 0;
    for (let at = end - 1; at >= 0; at -= 1) {
      if (text[at] === ")") depth += 1;
      if (text[at] === "(") depth -= 1;
      if (depth === 0) return text.slice(at, end);
    }
    return undefined;
  };
  /** Read only on the rows a rule keeps: `(case when <rule> then … end)`. */
  const onRuleRows =
    /^\(case when (?:cast\()?r\."ID"(?: as \w+\(1000\)\))? in \(select q\."id" from /;
  /**
   * A client's table on `dialect` whose field `value` is stored as
   * `type`: the engine reads a float as stored for its filters, sorts and
   * exact digits, and an Oracle DATE's day out of its stored value.
   */
  const client = (
    dialect: "sqlserver" | "oracle",
    type: string,
    access: Partial<EngineAccess>,
  ): EngineCatalog => {
    const table: EngineTable = {
      id: "c",
      storage: "external",
      physicalName: "x_c",
      external: {
        sourceId: "s",
        dialect,
        schema: dialect === "sqlserver" ? "dbo" : "SALES",
        name: "PAY",
        key: ["ID"],
      },
      columns: [
        {
          id: "c1",
          name: "holder",
          label: "Holder",
          fieldType: "text",
          config: {},
          physical: {
            name: "HOLDER",
            type: dialect === "oracle" ? "varchar2(20)" : "nvarchar(20)",
            zone: "UTC",
          },
        },
        {
          id: "c2",
          name: "value",
          label: "Value",
          fieldType: type === "date" ? "date" : "number",
          config: {},
          physical: { name: "VALUE", type, zone: "UTC" },
        },
      ],
    };
    return {
      table,
      tables: new Map([["c", table]]),
      readable: () => true,
      access: {
        hidden: () => false,
        readOnly: () => false,
        rowFilter: () => undefined,
        ...access,
      },
    };
  };
  const mine = rule("holder", "is", "me");
  const onMine: Partial<EngineAccess> = {
    shownOn: (_table, column) => (column === "value" ? mine : undefined),
  };
  const hidden: Partial<EngineAccess> = {
    hidden: (_table, column) => column === "value",
  };
  const asked = (filter: FilterGroup) =>
    ({
      limit: 10,
      filter,
      sort: [{ column: "value", direction: "desc" as const }],
    }) as const;

  it.each([
    ["sqlserver", "float"],
    ["sqlserver", "real"],
    ["oracle", "binary_double"],
  ] as const)(
    "reads a %s %s shown on some rows as stored on those rows only",
    (dialect, type) => {
      const sql = buildReadRows(
        client(dialect, type, onMine),
        asked(rule("value", "gt", 100)),
      );
      // The page's exact digits, the filter and the sort read it there.
      expect(itemOf(sql.text, "n")).toMatch(onRuleRows);
      expect(sql.text).toContain("ag_floats");
      expectBound(sql);
    },
  );

  it("reads a float as stored for whoever sees it on every row", () => {
    const sql = buildReadRows(
      client("sqlserver", "float", {}),
      asked(rule("value", "gt", 100)),
    );
    expect(itemOf(sql.text, "n")).toBe(`r."VALUE"`);
  });

  it("reads nothing stored of a float hidden on every row", () => {
    const sql = buildReadRows(
      client("sqlserver", "float", hidden),
      asked(rule("value", "gt", 100)),
    );
    expect(sql.text).not.toContain(`r."VALUE"`);
    expectBound(sql);
  });

  it("filters an Oracle DATE hidden from the reader on nothing it stores", () => {
    const sql = buildReadRows(
      client("oracle", "date", hidden),
      asked(rule("value", "is", { mode: "exact", date: "2026-01-10" })),
    );
    expect(sql.text).not.toContain(`r."VALUE"`);
    expectBound(sql);
  });

  it("filters an Oracle DATE shown on some rows on its stored day there only", () => {
    const sql = buildReadRows(
      client("oracle", "date", onMine),
      asked(rule("value", "is", { mode: "exact", date: "2026-01-10" })),
    );
    expect(itemOf(sql.text, "d")).toMatch(onRuleRows);
    const open = buildReadRows(
      client("oracle", "date", {}),
      asked(rule("value", "is", { mode: "exact", date: "2026-01-10" })),
    );
    expect(itemOf(open.text, "d")).toBe(`r."VALUE"`);
    expectBound(sql);
  });
});

describe("row access", () => {
  it("keeps only the rule's rows on the table itself, reading real values", () => {
    const catalog = withAccess({
      // The rule reads a field the reader cannot see: it still applies.
      hidden: (tableId, column) => tableId === ORDERS_ID && column === "status",
      rowFilter: (tableId) =>
        tableId === ORDERS_ID ? rule("status", "is", "Open") : undefined,
    });
    const sql = buildReadRows(catalog, { limit: 10 });
    expect(sql.text).toContain(
      `from "t_orders" r where r."id" in (select q."id" from (select r."id", r."status" as "status" from "t_orders" r) q where`,
    );
    expect(sql.values).toContain("Open");
    expectBound(sql);
  });

  it("restricts links, lookups, and rollups to the linked table's rule", () => {
    const catalog = withAccess({
      rowFilter: (tableId) =>
        tableId === CLIENTS_ID ? rule("city", "is", "Paris") : undefined,
    });
    const sql = buildReadRows(catalog, { limit: 10 });
    const scoped = sql.text.match(
      /t\d+\."id" in \(select q\."id" from \(select r\."id", r\."city" as "city" from "t_clients" r\) q where/g,
    );
    // The link labels and the city lookup both read clients.
    expect(scoped?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(sql.values.filter((value) => value === "Paris").length).toBe(
      scoped?.length,
    );
    expectBound(sql);
  });

  it("keeps no row when the rule no longer compiles", () => {
    const catalog = withAccess({
      rowFilter: (tableId) =>
        tableId === ORDERS_ID ? rule("gone", "is", "x") : undefined,
    });
    const sql = buildReadRows(catalog, {
      limit: 10,
      timeZone: "Europe/Paris",
    });
    expect(sql.text).toContain(`from "t_orders" r where (1 = 0)) q`);
    expect(sql.values).not.toContain("x");
    expectBound(sql);
  });

  it("keeps no row when a condition of the rule holds no value its field takes", () => {
    for (const kept of [
      rule("status", "is", ""),
      rule("price", "gt", "ten"),
      { conjunction: "and" as const, conditions: [] },
      {
        conjunction: "and" as const,
        conditions: [
          ...rule("status", "is", "Open").conditions,
          ...rule("price", "is", "abc").conditions,
        ],
      },
    ]) {
      const catalog = withAccess({
        rowFilter: (tableId) => (tableId === ORDERS_ID ? kept : undefined),
      });
      const sql = buildReadRows(catalog, { limit: 10 });
      expect(sql.text).toContain(`from "t_orders" r where (1 = 0)) q`);
      expect(sql.values).not.toContain("Open");
      expectBound(sql);
    }
  });

  it("keeps no row when a rule field fails to project", () => {
    const base = withAccess({
      rowFilter: (tableId) =>
        tableId === ORDERS_ID ? rule("broken", "is", "x") : undefined,
    });
    const catalog: EngineCatalog = {
      ...base,
      table: {
        ...base.table,
        columns: [
          ...orders.columns,
          {
            id: "o-broken",
            name: "broken",
            label: "Broken",
            fieldType: "formula",
            config: {
              expr: parseFormula('DATETIME_PARSE("01/02/2026", "DD/MM")', []),
            },
          },
        ],
      },
    };
    const sql = buildReadRows(catalog, { limit: 10 });
    expect(sql.text).toContain(`from "t_orders" r where (1 = 0)) q`);
    expect(sql.values).not.toContain("x");
    expectBound(sql);
  });

  it("substitutes the reader for me", () => {
    const catalog = withAccess({
      me: "00000000-0000-4000-8000-0000000000aa",
      rowFilter: (tableId) =>
        tableId === ORDERS_ID ? rule("title", "is", "me") : undefined,
    });
    const sql = buildReadRows(catalog, { limit: 10 });
    expectBound(sql);
  });

  it("scopes counts, groups, and aggregates the same way", () => {
    const catalog = withAccess({
      rowFilter: (tableId) =>
        tableId === ORDERS_ID ? rule("status", "is", "Open") : undefined,
    });
    const spec = { groupBy: [{ column: "status", direction: "asc" as const }] };
    for (const sql of [
      buildCountRows(catalog, spec),
      buildGroupCounts(catalog, spec),
      buildAggregates(catalog, spec, [{ column: "price", fn: "sum" }]),
    ]) {
      expect(sql?.text).toContain(`from "t_orders" r where r."id" in (`);
      if (sql) expectBound(sql);
    }
  });
});
