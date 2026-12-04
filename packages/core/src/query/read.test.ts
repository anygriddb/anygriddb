import { describe, expect, it } from "vitest";
import {
  buildAggregates,
  buildCountRows,
  buildGroupAggregates,
  buildGroupCounts,
  buildHistogram,
  buildReadRows,
  describeColumns,
  MAX_COMPUTED_TEXT,
  MAX_GROUPS,
  MAX_READ_LIMIT,
  readsComputedText,
  rowAfter,
} from "./read";
import { ceilingOf } from "../limits";
import {
  catalogFor,
  clients,
  CLIENTS_ID,
  orders,
} from "./fixtures.test-helpers";
import { parseFormula } from "../formula";
import { MARIADB, MYSQL, POSTGRES } from "./dialect";
import { ORACLE } from "./dialect-oracle";
import { SQLSERVER } from "./dialect-sqlserver";

describe("buildReadRows", () => {
  it("compiles formulas, links, lookups, and paging into one bound query", () => {
    const sql = buildReadRows(catalogFor(), {
      limit: 50,
      offset: 100,
      sort: [{ column: "total", direction: "desc" }],
      filter: {
        conjunction: "or",
        conditions: [
          { column: "status", op: "is", value: "Open" },
          { column: "total", op: "gt", value: 10 },
        ],
      },
      timeZone: "Europe/Paris",
    });
    expect(sql.text).toContain(`from "t_orders" r`);
    expect(sql.text).toContain(`(r."price" * r."qty") as "total"`);
    expect(sql.text).toContain(`jsonb_build_object('id', t`);
    expect(sql.text).toContain(`as "client_city"`);
    expect(sql.text).toMatch(
      /where \(\(lower\(q\."status"\) = lower\(\$\d+::text\)\) or \(q\."total" > \$\d+::numeric\)\)/,
    );
    // Rows the sorts tie on keep the order people gave them.
    expect(sql.text).toContain(`r."ag_position" as "ag_order_0"`);
    // The page's rows are found first, then written out in the same
    // order: no row the page skips is turned to JSON.
    expect(sql.text).toMatch(/^select q\."id".* from \(select q\.\* from \(/);
    expect(sql.text).toMatch(
      /order by q\."total" desc nulls last, q\."ag_order_0" asc, q\."ag_seq" asc limit \$\d+ offset \$\d+\) q order by q\."total" desc nulls last, q\."ag_order_0" asc, q\."ag_seq" asc$/,
    );
    expect(sql.values).not.toContain("Europe/Paris");
    expect(sql.values).toContain("Open");
    expect(sql.values.slice(-2)).toEqual([50, 100]);
    expect(sql.text).not.toMatch(/'Open'/);
  });

  it("reads AnyGridDB's rows after one, by its place then its number", () => {
    const sql = buildReadRows(catalogFor(), {
      limit: 1000,
      fields: ["status"],
      place: true,
      after: rowAfter({ ag_place: "12.5", ag_seq: 40 }),
    });
    expect(sql.text).toContain(`to_jsonb(q."ag_order_0"::text) as "ag_place"`);
    expect(sql.text).toMatch(
      /where \(q\."ag_order_0", q\."ag_seq"\) > \(\$\d+::numeric, \$\d+::bigint\)/,
    );
    expect(sql.values).toEqual(expect.arrayContaining(["12.5", "40"]));
    // A read answers without the place unless a whole read asks for it.
    expect(
      buildReadRows(catalogFor(), { limit: 10, fields: ["status"] }).text,
    ).not.toContain(`"ag_place"`);
  });

  it("refuses to read after a row in another order, or after nothing it wrote", () => {
    for (const spec of [
      {
        after: "12:40",
        sort: [{ column: "total", direction: "asc" as const }],
      },
      { after: "12:40", newestFirst: true },
      { after: "12; drop table t" },
      { after: "" },
    ]) {
      expect(() => buildReadRows(catalogFor(), { limit: 10, ...spec })).toThrow(
        expect.objectContaining({ code: "invalid_offset" }),
      );
    }
  });

  it("puts the rows a sort leaves together last made first, when asked", () => {
    const spec = {
      limit: 1,
      sort: [{ column: "total", direction: "desc" as const }],
    };
    // The order people gave the rows, then the order they came in, both
    // turned round: the first row read is the last of the sort.
    expect(
      buildReadRows(catalogFor(), { ...spec, newestFirst: true }).text,
    ).toMatch(
      /order by q\."total" desc nulls last, q\."ag_order_0" desc, q\."ag_seq" desc$/,
    );
    // A client's rows come in the order of their key: the greatest first.
    const table = {
      ...clients,
      storage: "external" as const,
      external: {
        sourceId: "s",
        dialect: "sqlserver" as const,
        schema: "dbo",
        name: "clients",
        key: ["client_no"],
      },
      columns: clients.columns.map((column) => ({
        ...column,
        physical: { name: column.name, type: "nvarchar(200)", zone: "UTC" },
      })),
    };
    const read = (newestFirst: boolean) =>
      buildReadRows(
        { ...catalogFor(), table, tables: new Map([[table.id, table]]) },
        { limit: 1, newestFirst },
      ).text;
    expect(read(false)).toMatch(/order by q\."ag_order_0" asc /);
    expect(read(true)).toMatch(/order by q\."ag_order_0" desc /);
  });

  it("hides an unreadable link target and degrades a broken formula", () => {
    const sql = buildReadRows(catalogFor(false), { limit: 10 });
    expect(sql.text).not.toContain("t_secret");
    expect(sql.text).toContain(`'[]'::jsonb as "codes"`);
    expect(sql.text).toContain(`null::text as "broken"`);
    const broken = sql.columns.find((column) => column.name === "broken");
    expect(broken?.error).toMatch(/Unknown column/);
    const readable = buildReadRows(catalogFor(true), { limit: 10 });
    expect(readable.text).toContain(`"j_codes"`);
  });

  it("rejects bad bounds, unknown columns, and operators that do not fit", () => {
    expect(() => buildReadRows(catalogFor(), { limit: 1001 })).toThrow(
      "Invalid limit",
    );
    expect(() => buildReadRows(catalogFor(), { limit: 1, offset: -1 })).toThrow(
      "Invalid offset",
    );
    expect(() =>
      buildReadRows(catalogFor(), {
        limit: 1,
        sort: [{ column: "nope", direction: "asc" }],
      }),
    ).toThrow("Unknown column: nope");
    expect(() =>
      buildReadRows(catalogFor(), {
        limit: 1,
        filter: {
          conjunction: "and",
          conditions: [{ column: "price", op: "contains", value: "1" }],
        },
      }),
    ).toThrow("Invalid filter");
  });

  it("reads 1 to 1000 whole rows a page, from an offset up to its ceiling", () => {
    const read = (spec: { limit: number; offset?: number }) => () =>
      buildReadRows(catalogFor(), spec);
    for (const limit of [0, -1, 1.5, Number.NaN, MAX_READ_LIMIT + 1]) {
      expect(read({ limit }), String(limit)).toThrow(
        expect.objectContaining({ code: "invalid_limit" }),
      );
    }
    const offsetCeiling = ceilingOf("read.offset");
    for (const offset of [-1, 0.5, Number.NaN, offsetCeiling + 1]) {
      expect(read({ limit: 1, offset }), String(offset)).toThrow(
        expect.objectContaining({ code: "invalid_offset" }),
      );
    }
    // Just inside each bound, the page is read and its bounds bound.
    for (const [limit, offset] of [
      [1, 0],
      [MAX_READ_LIMIT, offsetCeiling],
    ] as const) {
      expect(read({ limit, offset })().values.slice(-2)).toEqual([
        limit,
        offset,
      ]);
    }
  });

  it("names 1 to 1000 rows to read, and up to 1000 to leave out", () => {
    const ids = (count: number) =>
      Array.from(
        { length: count },
        (_, index) =>
          `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      );
    const read = (spec: { rowIds?: string[]; excludeRowIds?: string[] }) =>
      buildReadRows(catalogFor(), { limit: 10, ...spec });
    const refused: Array<[string, Parameters<typeof read>[0]]> = [
      ["no row", { rowIds: [] }],
      ["too many rows", { rowIds: ids(MAX_READ_LIMIT + 1) }],
      ["too many left out", { excludeRowIds: ids(MAX_READ_LIMIT + 1) }],
    ];
    for (const [label, spec] of refused) {
      expect(() => read(spec), label).toThrow(
        expect.objectContaining({ code: "invalid_limit" }),
      );
    }
    // The list travels as one bound value, whole.
    const list = JSON.stringify(ids(MAX_READ_LIMIT));
    const wanted = read({ rowIds: ids(MAX_READ_LIMIT) });
    expect(wanted.values).toContain(list);
    expect(wanted.text).toContain(`q."id" = any(`);
    const left = read({ excludeRowIds: ids(MAX_READ_LIMIT) });
    expect(left.values).toContain(list);
    expect(left.text).toContain(`not (q."id" = any(`);
  });
});

describe("formula errors (ADR 0036)", () => {
  const refs = [
    { name: "price", label: "Price" },
    { name: "checked", label: "Checked" },
  ];
  const formula = (name: string, source: string) => ({
    id: name,
    name,
    label: name === "checked" ? "Checked" : name,
    fieldType: "formula" as const,
    config: { expr: parseFormula(source, refs) },
  });
  const read = (...columns: ReturnType<typeof formula>[]) =>
    buildReadRows(
      {
        ...catalogFor(),
        table: { ...orders, columns: [...orders.columns, ...columns] },
      },
      { limit: 5 },
    );

  it("carries an error beside the value, through the fields that read it", () => {
    const sql = read(
      formula("checked", 'IF({Price} < 0, ERROR("négatif"), {Price})'),
      formula("doubled", "{Checked} * 2"),
      formula("caught", "IF(IS_ERROR({Checked}), 0, {Checked})"),
    );
    const errors = new Map(
      sql.columns.map((column) => [column.name, column.errorSql]),
    );
    // The message is bound, and reaches the fields that read the value.
    expect(sql.values).toContain("négatif");
    expect(errors.get("checked")).toMatch(/then coalesce\(\$\d+::text, ''\)/);
    expect(errors.get("doubled")).toMatch(/then coalesce\(\$\d+::text, ''\)/);
    expect(errors.get("caught")).toBeDefined();
    expect(sql.text).toMatch(/as "ag_errors"/);
    expect(sql.text).toContain("jsonb_strip_nulls(jsonb_build_object(");
  });

  it("costs nothing where no error can arise", () => {
    const sql = read(
      formula("checked", "IS_ERROR(ERROR())"),
      formula("plain", "{Price} + 1"),
    );
    expect(sql.columns.every((column) => column.errorSql === undefined)).toBe(
      true,
    );
    // Neither field has an entry among a row's errors.
    expect(sql.text).not.toContain("'checked',");
    expect(sql.text).not.toContain("'plain',");
  });

  it("gives a formula's text a bound, and an error past it", () => {
    const sql = read(formula("label", 'CONCAT({Price}, " EUR")'));
    expect(sql.text).toContain(
      `case when char_length(q."label") <= ${String(MAX_COMPUTED_TEXT)}`,
    );
    expect(sql.text).toContain("'label',");
    expect(sql.text).toContain("Text too long");
    expect(readsComputedText(sql)).toBe(true);
  });

  it("writes an object wider than one call of the engine takes", () => {
    const many = Array.from({ length: 60 }, (_, index) =>
      formula(`f${String(index)}`, 'CONCAT({Price}, "x")'),
    );
    const sql = read(...many);
    const calls = sql.text.match(/jsonb_build_object\(/g) ?? [];
    expect(calls.length).toBeGreaterThan(1);
    expect(sql.text).toContain(") || jsonb_build_object(");
  });
});

/** The positions a statement's placeholders read, outside quoted text. */
function positionsRead(text: string): number[] {
  const bare = text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, "");
  const found = [...bare.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
  return [...new Set(found)].sort((left, right) => left - right);
}

describe("a statement's parameters", () => {
  const withFormula = (source: string) => ({
    ...catalogFor(),
    table: {
      ...orders,
      columns: [
        ...orders.columns,
        {
          id: "f",
          name: "f",
          label: "f",
          fieldType: "formula" as const,
          config: {
            expr: parseFormula(source, [{ name: "price", label: "Price" }]),
          },
        },
      ],
    },
  });
  // Each compiles an argument, binds its literal, then keeps none of its
  // SQL: PostgreSQL cannot type a parameter nothing reads, and refuses the
  // whole statement.
  const sources = [
    "YEAR(1)",
    "T(1)",
    "BLANK() >= 1",
    'ARRAY_JOIN("x", "-")',
    "ABS(TODAY())",
    "1 + TODAY()",
  ];

  it.each(sources)(
    "binds nothing the statement does not read: %s",
    (source) => {
      const catalog = withFormula(source);
      const statements = [
        buildReadRows(catalog, { limit: 5 }),
        buildReadRows(catalog, { limit: 5, fields: ["price"] }),
        buildCountRows(catalog, {}),
        buildAggregates(catalog, {}, [{ column: "price", fn: "sum" }]),
      ];
      for (const statement of statements) {
        expect(positionsRead(statement.text)).toEqual(
          statement.values.map((_, index) => index + 1),
        );
      }
    },
  );

  it("keeps each value under the placeholder that reads it", () => {
    const catalog = withFormula('IF(YEAR(1) = 2, "kept", "other")');
    const statement = buildReadRows(catalog, { limit: 7, offset: 3 });
    expect(statement.values).toContain("kept");
    expect(statement.values).toContain("other");
    const at = (value: unknown) =>
      `$${String(statement.values.indexOf(value) + 1)}`;
    expect(positionsRead(statement.text)).toEqual(
      statement.values.map((_, index) => index + 1),
    );
    expect(statement.text).toContain(at("kept"));
    expect(statement.text).toContain(`limit ${at(7)} offset ${at(3)}`);
  });
});

describe("a value that holds nothing", () => {
  const withColumns = (
    ...columns: Array<(typeof orders.columns)[number]>
  ): typeof orders => ({ ...orders, columns: [...orders.columns, ...columns] });

  it("counts a zero and a false among a rollup's values", () => {
    // The clients gain a number and a checkbox for the rollups to count.
    const scored = {
      ...clients,
      columns: [
        ...clients.columns,
        {
          id: "c3",
          name: "score",
          label: "Score",
          fieldType: "number" as const,
          config: {},
        },
        {
          id: "c4",
          name: "vip",
          label: "Vip",
          fieldType: "boolean" as const,
          config: {},
        },
      ],
    };
    const rollup = (name: string, target: string) => ({
      id: name,
      name,
      label: name,
      fieldType: "rollup" as const,
      config: { relation: "client", target, fn: "counta" as const },
    });
    const base = catalogFor();
    const statement = buildReadRows(
      {
        ...base,
        table: withColumns(
          rollup("scores", "score"),
          rollup("vips", "vip"),
          rollup("cities", "city"),
        ),
        tables: new Map([...base.tables, [scored.id, scored]]),
      },
      { limit: 1, fields: ["scores", "vips", "cities"] },
    );
    const counted = (name: string) =>
      statement.columns.find((column) => column.name === name)?.sql ?? "";
    // A value is counted for being there, not for being true.
    expect(counted("scores")).toMatch(/\."score" is not null\)/);
    expect(counted("scores")).not.toContain("<> 0");
    expect(counted("vips")).toMatch(/\."vip" is not null\)/);
    // An empty text is still no value.
    expect(counted("cities")).toMatch(/\."city" <> ''/);
  });

  it("makes one group and one place in a sort of the empty and the never filled", () => {
    const catalog = catalogFor();
    const byTitle = buildReadRows(catalog, {
      limit: 5,
      sort: [{ column: "title", direction: "asc" }],
    });
    expect(byTitle.text).toContain(`nullif(q."title", '')`);
    const byTags = buildReadRows(catalog, {
      limit: 5,
      sort: [{ column: "tags", direction: "asc" }],
    });
    // A list with an order of its own already reads both as no position.
    expect(byTags.text).toContain(`"tags"[1]`);
    const groups = (column: string) =>
      buildGroupCounts(catalog, {
        groupBy: [{ column, direction: "asc" }],
      })?.text ?? "";
    expect(groups("title")).toContain(
      `case when (coalesce(q."title", '') = '') then null else q."title" end`,
    );
    expect(groups("tags")).toContain(
      `case when (coalesce(cardinality(q."tags"), 0) = 0) then null else q."tags" end`,
    );
    // A number and a choice have one way to be empty.
    expect(groups("price")).not.toContain("then null else");
    expect(groups("status")).not.toContain("then null else");
  });

  it("is what a formula in error reads as, whatever else it wrote", () => {
    const refs = [{ name: "price", label: "Price" }];
    const formula = (name: string, source: string) => ({
      id: name,
      name,
      label: name,
      fieldType: "formula" as const,
      config: { expr: parseFormula(source, refs) },
    });
    const statement = buildReadRows(
      {
        ...catalogFor(),
        table: withColumns(
          formula("tail", 'IF({Price} < 0, ERROR("neg"), "a") & "z"'),
          formula("plain", '{Price} & "z"'),
          formula("only", 'ERROR("always")'),
        ),
      },
      { limit: 5 },
    );
    const column = (name: string) =>
      statement.columns.find((item) => item.name === name);
    // The error was kept apart, and the rest of the text was the value.
    expect(column("tail")?.sql).toMatch(
      /^\(case when .+ is null then .+ end\)$/s,
    );
    expect(column("tail")?.sql).toContain(column("tail")?.errorSql ?? "none");
    // A formula that cannot be in error is written as it was.
    expect(column("plain")?.errorSql).toBeUndefined();
    expect(column("plain")?.sql).not.toMatch(/^\(case when .+ is null then/s);
    // A formula that is only an error is blank already.
    expect(column("only")?.errorSql).toBeDefined();
    expect(column("only")?.sql).not.toContain("case when");
  });
});

describe("a chain of formulas", () => {
  // Each reads the one before it; the first reads a cell.
  const chained = (length: number) => {
    const names = Array.from({ length }, (_, index) => `f${String(index + 1)}`);
    const refs = [
      { name: "price", label: "Price" },
      ...names.map((name) => ({ name, label: name })),
    ];
    return {
      ...catalogFor(),
      table: {
        ...orders,
        columns: [
          ...orders.columns,
          ...names.map((name, index) => ({
            id: name,
            name,
            label: name,
            fieldType: "formula" as const,
            config: {
              expr: parseFormula(
                index === 0 ? "{Price} + 1" : `{f${String(index)}} + 1`,
                refs,
              ),
            },
          })),
        ],
      },
    };
  };

  it("computes fifteen levels", () => {
    const catalog = chained(15);
    const last = buildReadRows(catalog, { limit: 1 }).columns.find(
      (column) => column.name === "f15",
    );
    expect(last?.error).toBeUndefined();
    expect(
      describeColumns(catalog).find((column) => column.name === "f15")?.cause,
    ).toBeUndefined();
  });

  it("says the sixteenth is too large, and reads the rest", () => {
    const catalog = chained(16);
    const statement = buildReadRows(catalog, { limit: 1 });
    const column = (name: string) =>
      statement.columns.find((item) => item.name === name);
    // It was blank, with nothing to say why.
    expect(column("f16")?.cause).toEqual({ code: "formula_too_large" });
    expect(column("f16")?.error).toBeDefined();
    expect(column("f15")?.error).toBeUndefined();
    expect(statement.text).toContain(`as "title"`);
    // What a save asks before it keeps a formula.
    expect(
      describeColumns(catalog).find((item) => item.name === "f16")?.cause,
    ).toEqual({ code: "formula_too_large" });
  });
});

describe("formulas a field cannot compute", () => {
  it("names the function whose arguments it refuses", () => {
    const refs = [{ name: "due", label: "Due" }];
    const sources = [
      'DATETIME_PARSE("01/02/2026", "DD/MM")',
      'DATETIME_PARSE("01/02/2026", "DD/MM/YYYY/DD")',
      'DATETIME_PARSE("2026-01-01 10", "YYYY-MM-DD HH")',
      'WORKDAY({Due}, 1, "2026-01-01, 01/05/2026")',
    ];
    const catalog = catalogFor();
    const table = {
      ...orders,
      columns: [
        ...orders.columns,
        ...sources.map((source, index) => ({
          id: `x${String(index)}`,
          name: `x${String(index)}`,
          label: `x${String(index)}`,
          fieldType: "formula" as const,
          config: { expr: parseFormula(source, refs) },
        })),
      ],
    };
    const sql = buildReadRows({ ...catalog, table }, { limit: 1 });
    for (const index of sources.keys()) {
      const column = sql.columns.find(
        (item) => item.name === `x${String(index)}`,
      );
      expect(column?.error, sources[index]).toMatch(/Invalid arguments/);
    }
  });

  it("reads JSON on PostgreSQL 16 and later only", () => {
    const json = {
      id: "j",
      name: "j",
      label: "j",
      fieldType: "formula" as const,
      config: { expr: parseFormula('JSON_EXTRACT("{}", "$.a")', []) },
    };
    const at = (serverVersion: number[]) =>
      buildReadRows(
        {
          ...catalogFor(),
          table: {
            ...orders,
            columns: [...orders.columns, json],
            serverVersion,
          },
        },
        { limit: 1 },
      ).columns.find((item) => item.name === "j");
    expect(at([15, 8])?.error).toMatch(/cannot compute/);
    expect(at([16, 0])?.error).toBeUndefined();
  });
});

describe("filters", () => {
  it("handles relative dates, sets, emptiness, and blank values", () => {
    const sql = buildReadRows(catalogFor(), {
      limit: 5,
      me: "11111111-1111-4111-8111-111111111111",
      filter: {
        conjunction: "and",
        conditions: [
          {
            column: "due",
            op: "is_within",
            value: { mode: "past_days", days: 7 },
          },
          { column: "tags", op: "has_any_of", value: ["vip"] },
          { column: "client", op: "contains", value: "acme" },
          { column: "title", op: "is_not_empty" },
          { column: "title", op: "contains", value: "" },
          {
            conjunction: "or",
            conditions: [
              { column: "client_city", op: "contains", value: "Paris" },
            ],
          },
        ],
      },
    });
    expect(sql.text).toMatch(/\(now\(\) at time zone \$\d+::text\)::date/);
    expect(sql.text).toContain(
      `coalesce(q."tags" && array(select jsonb_array_elements_text(`,
    );
    expect(sql.text).toContain(`e->>'label' ilike`);
    expect(sql.text).toContain(`(not (coalesce(q."title", '') = ''))`);
    expect(sql.values).toContain("%acme%");
    expect(sql.values).toContain(7);
    expect(sql.values).toContain('["vip"]');
  });

  it("filters a rollup on a link of the linked table by row id", () => {
    // A rollup's filter on a link used to compile that link as the label
    // list a formula reads (text[]), then ask for id membership as if it
    // were JSON of {id, label}: every read of the table then failed.
    const categoriesId = "00000000-0000-4000-8000-000000000099";
    const categoryId = "00000000-0000-4000-8000-0000000000aa";
    const categories = {
      id: categoriesId,
      storage: "native" as const,
      physicalName: "t_categories",
      primaryColumn: "name",
      columns: [
        {
          id: "g1",
          name: "name",
          label: "Name",
          fieldType: "text" as const,
          config: {},
        },
      ],
    };
    const clientsWithCategory = {
      ...clients,
      columns: [
        ...clients.columns,
        {
          id: "c9",
          name: "category",
          label: "Category",
          fieldType: "relation_one_to_many" as const,
          config: {},
          relation: {
            kind: "one_to_many" as const,
            direction: "forward" as const,
            targetTableId: categoriesId,
            fkColumn: "category",
          },
        },
      ],
    };
    const rollup = {
      id: "o99",
      name: "named",
      label: "Named",
      fieldType: "rollup" as const,
      config: {
        relation: "client",
        target: "name",
        fn: "count" as const,
        filter: {
          conjunction: "and" as const,
          conditions: [
            {
              column: "category",
              op: "has_any_of" as const,
              value: [categoryId],
            },
          ],
        },
      },
    };
    const statement = buildReadRows(
      {
        ...catalogFor(),
        table: { ...orders, columns: [...orders.columns, rollup] },
        tables: new Map([
          [CLIENTS_ID, clientsWithCategory],
          [categoriesId, categories],
        ]),
      },
      { limit: 1, fields: ["named"] },
    );
    const sql =
      statement.columns.find((column) => column.name === "named")?.sql ?? "";
    // Same shape as a page filter on a link: JSON of id and label, then
    // membership on the id as text.
    expect(sql).toContain("jsonb_build_object('id'");
    expect(sql).toContain("e->>'id' = any(");
    expect(sql).not.toMatch(/jsonb_array_elements\(\s*array\s*\(/);
    // Bound as a JSON list of texts, as a page filter on a link is.
    expect(statement.values).toContain(JSON.stringify([categoryId]));
  });

  it("keeps both ends of a range, leaves a blank end open, and refuses odd values", () => {
    const where = (conditions: unknown[]) =>
      buildReadRows(catalogFor(), {
        limit: 5,
        filter: { conjunction: "and", conditions: conditions as never },
      });
    const sql = where([
      { column: "total", op: "is_between", value: ["1.10", "2e3"] },
      { column: "due", op: "is_between", value: ["", "2026-03-31"] },
      { column: "price", op: "is_between", value: ["", ""] },
      { column: "qty", op: "is_between", value: ["x", "7"] },
    ]);
    expect(sql.text).toMatch(
      /\(q\."total" >= \$\d+::numeric and q\."total" <= \$\d+::numeric\)/,
    );
    expect(sql.text).toMatch(/\(q\."due" <= \$\d+::date\)/);
    expect(sql.text).not.toMatch(/q\."price" [<>]/);
    expect(sql.text).toMatch(/\(q\."qty" <= \$\d+::numeric\)/);
    expect(sql.values).toEqual(
      expect.arrayContaining(["1.1", "2000", "2026-03-31", "7"]),
    );
    expect(() =>
      where([{ column: "total", op: "is_between", value: ["1", "2", "3"] }]),
    ).toThrow("Invalid filter");
    expect(() =>
      where([{ column: "title", op: "is_between", value: ["a", "b"] }]),
    ).toThrow("Invalid filter");
  });
});

describe("search", () => {
  it("matches only the fields the read asked to show", () => {
    const limited = buildReadRows(catalogFor(), {
      limit: 10,
      search: "secret",
      fields: ["title"],
    });
    const where = limited.text.slice(limited.text.lastIndexOf(" where "));
    expect(where).toContain(`q."title"`);
    expect(where).not.toContain(`q."status"`);
    expect(where).not.toContain(`q."price"`);
    const open = buildReadRows(catalogFor(), { limit: 10, search: "secret" });
    expect(open.text).toContain(`q."status"`);
  });

  it("binds no text when the read holds no field to search", () => {
    const page = buildReadRows(catalogFor(), {
      limit: 10,
      search: "secret",
      fields: [],
    });
    expect(page.text.slice(page.text.lastIndexOf(" where "))).toContain(
      "false",
    );
    expect(page.values.join(" ")).not.toContain("secret");
    for (let index = 1; index <= page.values.length; index += 1) {
      expect(page.text).toContain(`$${String(index)}`);
    }
  });

  it("does not bind a time zone when fields limit the read and search is off", () => {
    const page = buildReadRows(catalogFor(), {
      limit: 10,
      fields: ["title"],
      timeZone: "UTC",
    });
    expect(page.values).not.toContain("UTC");
    for (let index = 1; index <= page.values.length; index += 1) {
      expect(page.text).toContain(`$${String(index)}`);
    }
  });
});

describe("count, groups, aggregates", () => {
  it("says where each group starts, in the order the rows are read", () => {
    const groupBy = [
      { column: "status", direction: "asc" as const },
      { column: "due", direction: "desc" as const },
    ];
    const page = buildReadRows(catalogFor(), { limit: 100, groupBy });
    // Values a sort calls equal but grouping keeps apart follow each other.
    expect(page.text).toMatch(
      / order by array_position\(.*q\."status"\) asc nulls last, to_jsonb\(q\."status"\), q\."due" desc nulls last, to_jsonb\(q\."due"\), q\."ag_order_0" asc, q\."ag_seq" asc limit /,
    );
    const placed = buildGroupCounts(
      catalogFor(),
      { groupBy },
      { starts: true },
    );
    // Every row numbered in that same order.
    expect(placed?.text).toMatch(
      /row_number\(\) over \(order by array_position\(.*q\."status"\) asc nulls last, to_jsonb\(q\."status"\), q\."due" desc nulls last, to_jsonb\(q\."due"\), q\."ag_order_0" asc, q\."ag_seq" asc\) as "rn" from /,
    );
    expect(placed?.text).toContain(
      `(min("rn") - 1)::int as "start", (max("rn") - min("rn") + 1)::int as "span"`,
    );
    expect(placed?.text).toMatch(/ order by "start", "depth" limit \$\d+$/);
    // Counts alone number no row: a kanban's stacks ask only for them.
    const counted = buildGroupCounts(catalogFor(), { groupBy });
    expect(counted?.text).not.toContain("row_number");
    expect(counted?.text).not.toContain(`"start"`);
  });

  it("places groups on every engine, ordered outside ROLLUP", () => {
    const input = {
      keys: 2,
      source: `select 1`,
      limit: 2000,
      bind: () => "$1",
    };
    for (const dialect of [POSTGRES, MYSQL, MARIADB, SQLSERVER, ORACLE]) {
      const placed = dialect.groupCounts({ ...input, starts: true });
      expect(placed, dialect.name).toContain(`min("rn") - 1`);
      expect(placed, dialect.name).toMatch(/order by (g2\.|r\.)?"start"/);
      const counted = dialect.groupCounts({ ...input, starts: false });
      expect(counted, dialect.name).not.toContain(`"rn"`);
      expect(counted, dialect.name).not.toContain("order by");
    }
    // MySQL orders no JSON array: the key's bytes order it.
    expect(MYSQL.groupKeyOrder(`k`)).toBe(`cast(cast(k as char) as binary)`);
    expect(POSTGRES.groupKeyOrder(`k`)).toBe(`k`);
  });

  it("counts, groups with grouping sets, and aggregates", () => {
    expect(buildCountRows(catalogFor(), { search: "x" }).text).toMatch(
      /^select count\(\*\)::int as "total" from \(select/,
    );
    const groups = buildGroupCounts(catalogFor(), {
      groupBy: [
        { column: "status", direction: "asc" },
        { column: "due", direction: "desc" },
      ],
    });
    expect(groups?.text).toContain(
      `group by grouping sets (("k0"), ("k0", "k1"))`,
    );
    expect(buildGroupCounts(catalogFor(), {})).toBeNull();
    const aggregates = buildAggregates(catalogFor(), {}, [
      { column: "total", fn: "sum" },
      { column: "title", fn: "count_empty" },
    ]);
    // The sum of an exact number is exact: decimal text (ADR 0023),
    // computed in a derived table and only then made JSON.
    expect(aggregates.text).toContain(`(sum(q."total"))::text as "a0"`);
    expect(aggregates.text).toMatch(
      /^select to_jsonb\(a\."a0"\) as "a0", to_jsonb\(a\."a1"\) as "a1" from \(select /,
    );
    expect(() =>
      buildAggregates(catalogFor(), {}, [{ column: "title", fn: "sum" }]),
    ).toThrow("Invalid aggregate");
  });

  it("carries only the columns each statement names", () => {
    const total = `(r."price" * r."qty") as "total"`;
    const link = `jsonb_build_object('id', t`;
    const lookup = `as "client_city"`;
    // A median reads the rows twice: both carry the one column summed.
    const median = buildAggregates(catalogFor(), {}, [
      { column: "total", fn: "median" },
    ]);
    expect(median.text.split(total)).toHaveLength(3);
    const count = buildCountRows(catalogFor(), {});
    for (const statement of [median, count]) {
      expect(statement.text).not.toContain(link);
      expect(statement.text).not.toContain(lookup);
      expect(statement.text).not.toContain("\u0000");
    }
    expect(count.text).toMatch(
      /^select count\(\*\)::int as "total" from \(select r\."id" from "t_orders" r\) q$/,
    );
    // What a filter, a search, a sort or a group reads is carried.
    const filtered = buildCountRows(catalogFor(), {
      filter: {
        conjunction: "and",
        conditions: [{ column: "client_city", op: "is_not_empty" }],
      },
    });
    expect(filtered.text).toContain(lookup);
    expect(filtered.text).not.toContain(total);
    const grouped = buildGroupCounts(catalogFor(), {
      groupBy: [{ column: "total", direction: "asc" }],
    });
    expect(grouped?.text).toContain(total);
    expect(grouped?.text).not.toContain(link);
    const page = buildReadRows(catalogFor(), {
      limit: 10,
      fields: ["title"],
      sort: [{ column: "total", direction: "desc" }],
    });
    expect(page.text).toContain(total);
    expect(page.text).not.toContain(link);
    // A page of every field carries every field.
    const whole = buildReadRows(catalogFor(), { limit: 10 });
    for (const sql of [total, link, lookup]) expect(whole.text).toContain(sql);
  });

  it("writes a column's SQL as it is, a `$'` in it included", () => {
    const catalog = {
      ...catalogFor(),
      table: {
        ...orders,
        columns: [
          ...orders.columns,
          {
            id: "v",
            name: "v",
            label: "v",
            fieldType: "formula" as const,
            config: {
              expr: parseFormula("VALUE({Title})", [
                { name: "title", label: "Title" },
              ]),
            },
          },
        ],
      },
    };
    // A number's pattern ends the text: `$'`.
    const statement = buildCountRows(catalog, {
      filter: {
        conjunction: "and",
        conditions: [{ column: "v", op: "is_not_empty" }],
      },
    });
    expect(statement.text).toContain(
      `\\s*$' then trim(r."title")::numeric end) as "v" from "t_orders" r) q where `,
    );
    expect(statement.text.match(/ from "t_orders" r\) q/g)).toHaveLength(1);
  });

  it("looks up a list whose SQL holds `$'` as it is", () => {
    const parts = {
      id: "c3",
      name: "parts",
      label: "Parts",
      fieldType: "formula" as const,
      config: {
        expr: parseFormula('SPLIT(IF(VALUE({City}) > 0, {City}, ""), ",")', [
          { name: "city", label: "City" },
        ]),
      },
    };
    const base = catalogFor();
    const catalog = {
      ...base,
      table: {
        ...orders,
        columns: [
          ...orders.columns,
          {
            id: "o20",
            name: "client_parts",
            label: "Client parts",
            fieldType: "lookup" as const,
            config: { relation: "client", target: "parts" },
          },
        ],
      },
      tables: new Map([
        ...base.tables,
        [CLIENTS_ID, { ...clients, columns: [...clients.columns, parts] }],
      ]),
    };
    const { text } = buildReadRows(catalog, {
      limit: 5,
      fields: ["client_parts"],
    });
    expect(text).toMatch(
      /from "t_clients" (t\d+) cross join unnest\(string_to_array\(\(case when coalesce\(\(\(case when \1\."city" ~ '[^']*\\s\*\$' then trim\(\1\."city"\)::numeric end\)/,
    );
  });

  it("describes column kinds, including formula results", () => {
    const kinds = Object.fromEntries(
      describeColumns(catalogFor()).map((column) => [column.name, column.kind]),
    );
    expect(kinds.total).toBe("number");
    expect(kinds.client).toBe("links");
    expect(kinds.client_city).toBe("array");
    expect(kinds.code_count).toBe("number");
    expect(kinds.created).toBe("datetime");
  });

  it("shows a duration's lookups and unit-keeping rollups as durations", () => {
    const base = catalogFor();
    const clientsWithWait = {
      ...clients,
      columns: [
        ...clients.columns,
        {
          id: "c3",
          name: "wait",
          label: "Wait",
          fieldType: "duration" as const,
          config: { durationFormat: "h:mm:ss" as const },
        },
      ],
    };
    const rollup = (name: string, fn: "sum" | "variance" | "std_dev_pop") => ({
      id: name,
      name,
      label: name,
      fieldType: "rollup" as const,
      config: { relation: "client", target: "wait", fn },
    });
    const catalog = {
      ...base,
      table: {
        ...base.table,
        columns: [
          ...base.table.columns,
          rollup("wait_sum", "sum"),
          rollup("wait_var", "variance"),
          rollup("wait_spread", "std_dev_pop"),
          {
            id: "wait_list",
            name: "wait_list",
            label: "wait_list",
            fieldType: "lookup" as const,
            config: { relation: "client", target: "wait" },
          },
        ],
      },
      tables: new Map([...base.tables, [CLIENTS_ID, clientsWithWait]]),
    };
    const durations = Object.fromEntries(
      describeColumns(catalog).map((column) => [column.name, column.duration]),
    );
    expect(durations.wait_sum).toBe("h:mm:ss");
    expect(durations.wait_spread).toBe("h:mm:ss");
    expect(durations.wait_list).toBe("h:mm:ss");
    // Squared seconds are not a duration.
    expect(durations.wait_var).toBeUndefined();
    expect(durations.client_city).toBeUndefined();
  });
});

describe("the row's id as a field (ADR 0063)", () => {
  const ref = {
    id: "o99",
    name: "ref",
    label: "Ref",
    fieldType: "row_id" as const,
    config: {},
  };

  it("reads, filters, and sorts by the id every client names the row by", () => {
    const sql = buildReadRows(
      {
        ...catalogFor(),
        table: { ...orders, columns: [...orders.columns, ref] },
      },
      {
        limit: 5,
        filter: {
          conjunction: "and",
          conditions: [
            {
              column: "ref",
              op: "is",
              value: "0190a8b0-0000-7000-8000-000000000001",
            },
          ],
        },
        sort: [{ column: "ref", direction: "asc" }],
      },
    );
    expect(sql.text).toContain(`r."id"::text as "ref"`);
    expect(sql.values).toContain("0190a8b0-0000-7000-8000-000000000001");
    expect(sql.text).toMatch(
      /order by lower\(nullif\(q\."ref", ''\)\) asc nulls last/,
    );
    expect(sql.columns.find((column) => column.name === "ref")?.kind).toBe(
      "text",
    );
  });

  it("reads a client table's key on its own engine, and never a stored column", () => {
    const table = {
      ...clients,
      storage: "external" as const,
      external: {
        sourceId: "s",
        dialect: "sqlserver" as const,
        schema: "dbo",
        name: "clients",
        key: ["client_no"],
      },
      columns: [
        ...clients.columns.map((column) => ({
          ...column,
          physical: { name: column.name, type: "nvarchar(200)", zone: "UTC" },
        })),
        ref,
      ],
    };
    const sql = buildReadRows(
      {
        ...catalogFor(),
        table,
        tables: new Map([[table.id, table]]),
      },
      { limit: 5 },
    );
    expect(sql.text).toContain(
      `cast(r."client_no" as nvarchar(1000)) as "ref"`,
    );
    expect(sql.text).not.toContain(`r."ref"`);
  });
});

describe("buildHistogram", () => {
  it("counts the rows in equal bins of a number field", () => {
    const sql = buildHistogram(
      catalogFor(),
      { timeZone: "UTC" },
      { column: "price", lo: 0, hi: 100, bins: 10 },
    );
    // The least value and a bin's width are bound, as decimals the
    // engine is told are numbers; the greatest is not.
    expect(sql.values).toEqual(expect.arrayContaining(["0", "10"]));
    expect(sql.values).not.toContain("100");
    expect(sql.text).toMatch(/- \$\d+::numeric\) \/ \$\d+::numeric\)/);
    // A place past the last bin is the last bin: the greatest value's.
    expect(sql.text).toContain("least(9, greatest(0, floor(");
    expect(sql.text).toContain(`as "k0"`);
    expect(sql.text).toContain("count(*)");
    // Rows without a value are in no bin.
    expect(sql.text).toContain(`q."price" is not null`);
  });

  it("puts every row in the first bin when all hold the same value", () => {
    const sql = buildHistogram(
      catalogFor(),
      { timeZone: "UTC" },
      { column: "price", lo: 7, hi: 7, bins: 10 },
    );
    expect(sql.text).not.toContain("floor(");
    expect(sql.values).not.toContain("7");
  });

  it("refuses a field that is no number, and bounds that make no bins", () => {
    const histogram = (input: {
      column: string;
      lo: number;
      hi: number;
      bins: number;
    }) => buildHistogram(catalogFor(), { timeZone: "UTC" }, input);
    expect(() =>
      histogram({ column: "status", lo: 0, hi: 1, bins: 8 }),
    ).toThrow("Invalid column");
    expect(() =>
      histogram({ column: "nowhere", lo: 0, hi: 1, bins: 8 }),
    ).toThrow("Unknown column");
    for (const input of [
      { lo: 0, hi: 1, bins: 1 },
      { lo: 0, hi: 1, bins: 41 },
      { lo: 0, hi: 1, bins: 2.5 },
      { lo: 2, hi: 1, bins: 8 },
      { lo: Number.NaN, hi: 1, bins: 8 },
      { lo: 0, hi: Number.POSITIVE_INFINITY, bins: 8 },
    ]) {
      expect(() => histogram({ column: "price", ...input })).toThrow(
        "Invalid arguments",
      );
    }
  });
});

describe("buildGroupAggregates", () => {
  const keyOf = (
    column: string,
    span?: "week" | "month" | "quarter" | "year",
    timeZone = "UTC",
  ) =>
    buildGroupAggregates(
      catalogFor(),
      { timeZone },
      {
        groups: [column],
        item: { column: "total", fn: "sum" },
        spans: [span],
      },
    ).text;

  it("groups a date by the first day of its week, month, quarter, or year", () => {
    for (const span of ["week", "month", "quarter", "year"] as const) {
      expect(keyOf("due", span)).toContain(
        `to_jsonb(date_trunc('${span}', q."due")::date) as "k0"`,
      );
    }
    // An instant is first the day it is where the reader is.
    expect(keyOf("created", "month", "Europe/Paris")).toMatch(
      /to_jsonb\(date_trunc\('month', .*at time zone.*\)::date\) as "k0"/,
    );
  });

  it("returns as many groups as asked, never more than the ceiling", () => {
    const limitOf = (limit?: number) =>
      buildGroupAggregates(
        catalogFor(),
        {},
        {
          groups: ["status"],
          item: { column: "total", fn: "sum" },
          ...(limit === undefined ? {} : { limit }),
        },
      ).values.at(-1);
    expect(limitOf(10)).toBe(10);
    expect(limitOf(MAX_GROUPS)).toBe(MAX_GROUPS);
    expect(limitOf(MAX_GROUPS + 1)).toBe(MAX_GROUPS);
    expect(limitOf()).toBe(MAX_GROUPS);
  });

  it("leaves a date to its day without a span, and a span means nothing to a text", () => {
    expect(keyOf("due")).not.toContain("date_trunc");
    expect(keyOf("status", "month")).not.toContain("date_trunc");
    expect(keyOf("status", "month")).toBe(keyOf("status"));
  });

  it("orders the groups by their keys on every engine, MySQL's by their bytes", () => {
    const input = {
      keys: 2,
      source: "select 1",
      value: "count(*)",
      kind: "number" as const,
      limit: 2000,
      bind: () => "?",
    };
    // MySQL sorts no JSON array: ordered by the keys themselves, the
    // groups past the limit would be any.
    for (const dialect of [MYSQL, MARIADB]) {
      expect(dialect.groupAggregates(input), dialect.name).toMatch(
        /order by cast\(cast\("k0" as char\) as binary\), cast\(cast\("k1" as char\) as binary\) limit 2000$/,
      );
    }
    expect(POSTGRES.groupAggregates(input)).toContain(
      `order by "k0", "k1" limit`,
    );
  });

  it("finds a quarter's first day on every engine", () => {
    expect(POSTGRES.startOf("d", "quarter")).toBe(
      `date_trunc('quarter', d)::date`,
    );
    for (const dialect of [MYSQL, MARIADB]) {
      expect(dialect.startOf("d", "quarter")).toBe(
        "date_add(makedate(year(d), 1), interval quarter(d) - 1 quarter)",
      );
    }
    expect(SQLSERVER.startOf("d", "quarter")).toBe(
      "datefromparts(year(d), (datepart(quarter, d) - 1) * 3 + 1, 1)",
    );
    expect(ORACLE.startOf("d", "quarter")).toBe("trunc(d, 'Q')");
  });
});

describe("what an engine cannot compare", () => {
  const external = (dialect: "oracle" | "sqlserver", type: string) => {
    // A copy: the fixture's table is shared with every other test.
    const shared = catalogFor();
    const catalog = {
      ...shared,
      table: {
        ...shared.table,
        columns: shared.table.columns.map((column) => ({ ...column })),
      },
    };
    const title = catalog.table.columns.find((item) => item.name === "title");
    if (title)
      title.physical = {
        name: "TITLE",
        type,
        zone: "UTC",
      };
    catalog.table.external = {
      sourceId: "s",
      dialect,
      schema: "dbo",
      name: "T",
      key: ["ID"],
    };
    catalog.table.storage = "external";
    return catalog;
  };

  it("groups no links on Oracle, and says so of the field", () => {
    const catalog = external("oracle", "varchar2(50)");
    const links = describeColumns(catalog).find((c) => c.kind === "links");
    expect(links?.noGroup).toBe(true);
    expect(() =>
      buildReadRows(catalog, {
        limit: 5,
        groupBy: [{ column: links?.name ?? "", direction: "asc" }],
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_group" }));
    const elsewhere = describeColumns(catalogFor()).find(
      (c) => c.kind === "links",
    );
    expect(elsewhere?.noGroup).toBeUndefined();
  });

  it("reads SQL Server's old large texts as text it can sort", () => {
    for (const type of ["ntext", "text"]) {
      const page = buildReadRows(external("sqlserver", type), {
        limit: 5,
        sort: [{ column: "title", direction: "asc" }],
      });
      expect(page.text).toContain('cast(r."TITLE" as nvarchar(max))');
    }
    expect(
      buildReadRows(external("sqlserver", "image"), { limit: 5 }).text,
    ).toContain('cast(r."TITLE" as varbinary(max))');
    const page = buildReadRows(external("sqlserver", "nvarchar(50)"), {
      limit: 5,
    });
    expect(page.text).not.toContain('cast(r."TITLE" as nvarchar(max))');
  });
});
