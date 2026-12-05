import { describe, expect, it } from "vitest";
import {
  buildInsert,
  buildInsertLinks,
  buildInsertMany,
  buildInserts,
  buildReadStatuses,
  buildNonNullValues,
  buildRestoreRow,
  buildSetStatus,
  buildUpdate,
} from "./write";

const columns = [
  { name: "title", fieldType: "text" as const, config: {} },
  { name: "price", fieldType: "number" as const, config: {} },
  {
    name: "tags",
    fieldType: "multi_select" as const,
    config: { options: [{ name: "vip", color: "red" as const }] },
  },
  { name: "total", fieldType: "formula" as const, config: {} },
];

describe("write builders", () => {
  it("binds scalars and arrays with casts", () => {
    const insert = buildInsert({
      table: "t_orders",
      columns,
      values: { title: "A", price: 2, tags: ["vip"] },
    });
    expect(insert.text).toBe(
      `insert into "t_orders" ("title", "price", "tags") values ($1::text, $2::numeric, array(select jsonb_array_elements_text($3::text::jsonb))::text[]) returning "id"`,
    );
    expect(insert.values).toEqual(["A", 2, '["vip"]']);
    const update = buildUpdate({
      table: "t_orders",
      columns,
      id: "11111111-1111-4111-8111-111111111111",
      values: { price: null },
    });
    expect(update.text).toBe(
      `update "t_orders" set "price" = null where "id" = $1::uuid returning "id"`,
    );
  });

  it("writes rows that set the same fields in one statement, in their order", () => {
    const insert = buildInsertMany({
      table: "t_orders",
      columns,
      rows: [
        { title: "A", price: 2, tags: ["vip"] },
        { title: "B", price: null, tags: null },
      ],
    });
    expect(insert.text).toBe(
      `insert into "t_orders" ("title", "price", "tags") select "c0", "c1", "c2" from (values ($1::text, $2::numeric, array(select jsonb_array_elements_text($3::text::jsonb))::text[], 0), ($4::text, null::numeric, null::text[], 1)) as r ("c0", "c1", "c2", "n") order by "n" returning "id"`,
    );
    expect(insert.values).toEqual(["A", 2, '["vip"]', "B"]);
    // The same fields named in another order are the same row shape.
    expect(
      buildInsertMany({
        table: "t_orders",
        columns,
        rows: [
          { title: "A", price: 1 },
          { price: 2, title: "B" },
        ],
      }).values,
    ).toEqual(["A", 1, "B", 2]);
  });

  it("refuses rows of different fields, no rows, and computed columns in one statement", () => {
    expect(() =>
      buildInsertMany({
        table: "t_orders",
        columns,
        rows: [{ title: "A" }, { title: "B", price: 1 }],
      }),
    ).toThrow("Invalid column count");
    expect(() =>
      buildInsertMany({
        table: "t_orders",
        columns,
        rows: [{ title: "A" }, { price: 1 }],
      }),
    ).toThrow("Invalid column count");
    expect(() =>
      buildInsertMany({ table: "t_orders", columns, rows: [] }),
    ).toThrow("Invalid limit");
    expect(() =>
      buildInsertMany({ table: "t_orders", columns, rows: [{}] }),
    ).toThrow();
    expect(() =>
      buildInsertMany({ table: "t_orders", columns, rows: [{ total: "1" }] }),
    ).toThrow("Formula column is computed");
  });

  it("groups the rows that follow each other with the same fields", () => {
    const rows: Array<Record<string, string | number>> = [
      { title: "A" },
      { title: "B" },
      { title: "C", price: 1 },
      {},
      { title: "D" },
    ];
    const statements = buildInserts({ table: "t_orders", columns, rows });
    // Their order is kept: a row of other fields starts a new statement.
    expect(statements.map((item) => item.rows)).toEqual([2, 1, 1, 1]);
    expect(statements.map((item) => item.statement.values)).toEqual([
      ["A", "B"],
      ["C", 1],
      [],
      ["D"],
    ]);
    expect(statements[2]?.statement.text).toBe(
      `insert into "t_orders" default values returning "id"`,
    );
    expect(buildInserts({ table: "t_orders", columns, rows: [] })).toEqual([]);
    // A statement carries a bounded number of values.
    const many = buildInserts({
      table: "t_orders",
      columns,
      rows: Array.from({ length: 1_200 }, (_, index) => ({
        title: `Row ${String(index)}`,
      })),
    });
    expect(many.map((item) => item.rows)).toEqual([500, 500, 200]);
  });

  it("gives each row the place asked for, and refuses a place that is not a number", () => {
    const statements = buildInserts({
      table: "t_orders",
      columns,
      rows: [{ title: "A" }, { title: "B" }, {}],
      positions: ["1.5", "1.75", "-2"],
    });
    expect(statements.map((item) => item.rows)).toEqual([2, 1]);
    expect(statements[0]?.statement.text).toBe(
      `insert into "t_orders" ("title", "ag_position") select "c0", "cp" from (values ($1::text, $2::numeric, 0), ($3::text, $4::numeric, 1)) as r ("c0", "cp", "n") order by "n" returning "id"`,
    );
    expect(statements[0]?.statement.values).toEqual(["A", "1.5", "B", "1.75"]);
    expect(statements[1]?.statement.text).toBe(
      `insert into "t_orders" ("ag_position") values ($1::numeric) returning "id"`,
    );
    expect(statements[1]?.statement.values).toEqual(["-2"]);
    expect(() =>
      buildInserts({
        table: "t_orders",
        columns,
        rows: [{ title: "A" }],
        positions: ["1); drop table t_orders; --"],
      }),
    ).toThrow("Invalid place");
    expect(() =>
      buildInserts({
        table: "t_orders",
        columns,
        rows: [{ title: "A" }, { title: "B" }],
        positions: ["1"],
      }),
    ).toThrow("Invalid place");
    expect(() =>
      buildInsert({ table: "t_orders", columns, values: {}, position: "1e5" }),
    ).toThrow("Invalid place");
  });

  it("keeps each row's sequence number when asked, and refuses one that is not", () => {
    const statements = buildInserts({
      table: "t_orders",
      columns,
      rows: [{ title: "A" }, { title: "B" }, {}],
      positions: ["1.5", "1.75", "-2"],
      seqs: ["7", "9", "12"],
    });
    expect(statements[0]?.statement.text).toBe(
      `insert into "t_orders" ("title", "ag_position", "ag_seq") select "c0", "cp", "cs" from (values ($1::text, $2::numeric, $3::bigint, 0), ($4::text, $5::numeric, $6::bigint, 1)) as r ("c0", "cp", "cs", "n") order by "n" returning "id"`,
    );
    expect(statements[0]?.statement.values).toEqual([
      "A",
      "1.5",
      "7",
      "B",
      "1.75",
      "9",
    ]);
    expect(statements[1]?.statement.text).toBe(
      `insert into "t_orders" ("ag_position", "ag_seq") values ($1::numeric, $2::bigint) returning "id"`,
    );
    expect(statements[1]?.statement.values).toEqual(["-2", "12"]);
    for (const seqs of [["0"], ["-1"], ["1; drop table t_orders"], []]) {
      expect(() =>
        buildInserts({
          table: "t_orders",
          columns,
          rows: [{ title: "A" }],
          seqs,
        }),
      ).toThrow("Invalid");
    }
  });

  it("keeps each row's dates and authors when asked, and refuses bad ones", () => {
    const author = "11111111-1111-4111-8111-111111111111";
    const stamp = {
      createdAt: "2026-03-01T08:15:30.123456Z",
      updatedAt: "2026-03-02T09:00:00.000001Z",
      createdBy: author,
      updatedBy: null,
    };
    const statements = buildInserts({
      table: "t_orders",
      columns,
      rows: [{ title: "A" }, {}],
      seqs: ["7", "9"],
      stamps: [stamp, stamp],
    });
    expect(statements[0]?.statement.text).toBe(
      `insert into "t_orders" ("title", "ag_seq", "ag_created_at", "ag_updated_at", "ag_created_by", "ag_updated_by") select "c0", "cs", "kc", "ku", "kb", "kw" from (values ($1::text, $2::bigint, $3::timestamptz, $4::timestamptz, $5::uuid, null::uuid, 0)) as r ("c0", "cs", "kc", "ku", "kb", "kw", "n") order by "n" returning "id"`,
    );
    expect(statements[0]?.statement.values).toEqual([
      "A",
      "7",
      stamp.createdAt,
      stamp.updatedAt,
      author,
    ]);
    expect(statements[1]?.statement.text).toBe(
      `insert into "t_orders" ("ag_seq", "ag_created_at", "ag_updated_at", "ag_created_by", "ag_updated_by") values ($1::bigint, $2::timestamptz, $3::timestamptz, $4::uuid, null::uuid) returning "id"`,
    );
    for (const wrong of [
      { ...stamp, createdAt: "yesterday" },
      { ...stamp, updatedAt: "2026-03-02 09:00:00" },
      { ...stamp, createdBy: "someone" },
    ]) {
      expect(() =>
        buildInserts({
          table: "t_orders",
          columns,
          rows: [{ title: "A" }],
          stamps: [wrong],
        }),
      ).toThrow("Invalid");
    }
    expect(() =>
      buildInserts({
        table: "t_orders",
        columns,
        rows: [{ title: "A" }, { title: "B" }],
        stamps: [stamp],
      }),
    ).toThrow("Invalid");
  });

  it("locks rows together, in the order of their ids", () => {
    const first = "aaaaaaaa-0000-4000-8000-000000000001";
    const second = "aaaaaaaa-0000-4000-8000-000000000002";
    const lock = buildReadStatuses({ table: "t_orders", ids: [second, first] });
    expect(lock.text).toBe(
      `select "id", "ag_status" from "t_orders" where "id" = any(array(select jsonb_array_elements_text($1::text::jsonb))::uuid[]) order by "id" for update`,
    );
    expect(lock.values).toEqual([JSON.stringify([second, first])]);
    expect(() => buildReadStatuses({ table: "t_orders", ids: [] })).toThrow(
      "Invalid limit",
    );
    expect(() =>
      buildReadStatuses({ table: "t_orders", ids: ["1 or 1=1"] }),
    ).toThrow("Invalid row id");
  });

  it("takes up to 10,000 ids at once, and refuses more", () => {
    const ids = (count: number) =>
      new Array<string>(count).fill("aaaaaaaa-0000-4000-8000-000000000001");
    const lock = (count: number) => () =>
      buildReadStatuses({ table: "t_orders", ids: ids(count) });
    expect(lock(10_000)().values).toEqual([JSON.stringify(ids(10_000))]);
    expect(lock(10_001)).toThrow("Invalid limit");
  });

  it("writes up to 200 fields of a row, and refuses more", () => {
    const many = Array.from({ length: 201 }, (_, index) => ({
      name: `f${String(index)}`,
      fieldType: "text" as const,
      config: {},
    }));
    const values = (count: number) =>
      Object.fromEntries(
        many.slice(0, count).map((column) => [column.name, "x"]),
      );
    const update = (count: number) => () =>
      buildUpdate({
        table: "t_orders",
        columns: many,
        id: "11111111-1111-4111-8111-111111111111",
        values: values(count),
      });
    expect(update(200)().values).toHaveLength(201);
    expect(update(201)).toThrow("Invalid column count");
  });

  it("writes up to 500 rows in one statement, each with its place, number and stamp", () => {
    const rows = (count: number) =>
      new Array<Record<string, string>>(count).fill({ title: "A" });
    const insert = (count: number) => () =>
      buildInsertMany({ table: "t_orders", columns, rows: rows(count) });
    expect(insert(500)().text).toContain(`, 499)) as r ("c0", "n")`);
    expect(insert(501)).toThrow("Invalid limit");
    const stamp = {
      createdAt: "2026-03-01T08:15:30.123456Z",
      updatedAt: "2026-03-01T08:15:30.123456Z",
      createdBy: null,
      updatedBy: null,
    };
    const two = { table: "t_orders", columns, rows: rows(2) };
    // One per row: as many as the rows, never one more or one less.
    expect(
      buildInsertMany({
        ...two,
        positions: ["1", "2"],
        seqs: ["1", "2"],
        stamps: [stamp, stamp],
      }).values,
    ).toHaveLength(2 * 5);
    for (const [label, extra, code] of [
      ["three places", { positions: ["1", "2", "3"] }, "Invalid place"],
      ["one place", { positions: ["1"] }, "Invalid place"],
      ["three numbers", { seqs: ["1", "2", "3"] }, "Invalid body"],
      ["one number", { seqs: ["1"] }, "Invalid body"],
      ["three stamps", { stamps: [stamp, stamp, stamp] }, "Invalid body"],
      ["one stamp", { stamps: [stamp] }, "Invalid body"],
    ] as const) {
      expect(() => buildInsertMany({ ...two, ...extra }), label).toThrow(code);
    }
  });

  it("rejects computed columns, bad values, and bad ids", () => {
    expect(() =>
      buildInsert({ table: "t_orders", columns, values: { total: 1 } }),
    ).toThrow("Formula column is computed");
    expect(() =>
      buildInsert({ table: "t_orders", columns, values: { tags: ["nope"] } }),
    ).toThrow("Invalid cell");
    expect(() =>
      buildUpdate({
        table: "t_orders",
        columns,
        id: "1",
        values: { title: "x" },
      }),
    ).toThrow("Invalid row id");
    expect(() =>
      buildInsertLinks({
        junction: "j_x",
        leftIds: ["11111111-1111-4111-8111-111111111111"],
        rightIds: [],
      }),
    ).toThrow("Invalid link");
  });

  it("caps non-null value reads at the page limit", () => {
    const sql = buildNonNullValues({
      table: "t_orders",
      column: "files",
      limit: 1000,
      offset: 1000,
    });
    expect(sql.text).toContain("order by ctid limit $1 offset $2");
    expect(sql.values).toEqual([1000, 1000]);
    expect(() =>
      buildNonNullValues({ table: "t_orders", column: "files", limit: 1001 }),
    ).toThrow("Invalid limit");
    expect(() =>
      buildNonNullValues({
        table: "t_orders",
        column: "files",
        limit: 10,
        offset: -1,
      }),
    ).toThrow("Invalid limit");
  });

  it("restores a row as a draft with its identity, from the event that kept it", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const event = "22222222-2222-4222-8222-222222222222";
    const restore = buildRestoreRow({
      table: "t_orders",
      columns: [{ name: "title", fieldType: "text" }],
      values: { title: "kept" },
      id,
      event,
    });
    expect(restore.text).toContain(
      `("id", "ag_seq", "ag_created_at", "ag_created_by", "title", "ag_position")`,
    );
    // A row deleted before rows had a place comes back at its number.
    const place = `coalesce((s."o" ->> 'ag_position')::numeric, (s."o" ->> 'ag_seq')::numeric)`;
    // A number no table can go on from is not given back.
    expect(restore.text).toContain(
      `case when (s."o" ->> 'ag_seq')::bigint <= 4503599627370496 then (s."o" ->> 'ag_seq')::bigint else nextval(pg_get_serial_sequence('"t_orders"', 'ag_seq')) end`,
    );
    expect(restore.text).toContain(
      `case when abs(${place}) <= 4503599627370496 then ${place} else nextval('ag_row_position') end`,
    );
    expect(restore.text).not.toContain("ag_status");
    // Its identity is read where the trail holds it; its fields come as
    // they read now, a number as its exact text.
    expect(restore.text).toContain(`e."old_value" as "o"`);
    expect(restore.values).toEqual([event, id, '{"title":"kept"}']);
    expect(() =>
      buildRestoreRow({
        table: "t_orders",
        columns: [],
        values: {},
        id: "",
        event,
      }),
    ).toThrow("Invalid row id");
    expect(() =>
      buildRestoreRow({
        table: "t_orders",
        columns: [],
        values: {},
        id,
        event: "1 or 1",
      }),
    ).toThrow("Invalid row id");
  });
});

describe("a row's status", () => {
  const table = "t_0123456789abcdef0123456789abcdef";
  const id = "01a20f78-5b12-7fb3-8b21-57bf427eb4cc";

  it("is any state a circuit may name, bound as a value", () => {
    expect(buildSetStatus({ table, id, status: "in_review" })).toEqual({
      text: `update "${table}" set "ag_status" = $1 where "id" = $2 returning "id"`,
      values: ["in_review", id],
    });
  });

  it("is refused when it is not a state's key", () => {
    for (const status of ["", "In review", "draft; drop", "1st"]) {
      expect(() => buildSetStatus({ table, id, status })).toThrow(
        "Invalid status",
      );
    }
  });
});
