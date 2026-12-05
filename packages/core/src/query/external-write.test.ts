import { describe, expect, it } from "vitest";
import { AppError } from "../errors";
import type { DialectName } from "./dialect";
import type { EngineColumn, EngineTable } from "./engine";
import {
  buildExternalDelete,
  buildExternalInsert,
  buildExternalLock,
  buildExternalUpdate,
  buildInsertedId,
  keyParam,
  keyValues,
  sameCell,
  type StoredColumn,
} from "./external-write";

function column(
  name: string,
  fieldType: EngineColumn["fieldType"],
  type: string,
  zone = "UTC",
): StoredColumn {
  return {
    id: name,
    name,
    label: name,
    fieldType,
    config: {},
    physical: { name, type, zone },
  };
}

function table(
  dialect: DialectName,
  key: string[],
  columns: StoredColumn[],
  tracked?: boolean,
): EngineTable {
  return {
    id: "t",
    storage: "external",
    physicalName: "x_t",
    external: {
      sourceId: "s",
      dialect,
      schema: "app",
      name: "lines",
      key,
      ...(tracked === undefined ? {} : { tracked }),
    },
    columns,
  };
}

const id = column("id", "number", "integer");

describe("keyValues", () => {
  it("reads one key column as the id itself", () => {
    expect(keyValues(table("postgres", ["id"], [id]), "1001")).toEqual([
      "1001",
    ]);
  });

  it("reads several as JSON, keeping a bigint's digits", () => {
    const pg = table("postgres", ["a", "b"], []);
    expect(keyValues(pg, '[9007199254740993, "A-\\"7"]')).toEqual([
      "9007199254740993",
      'A-"7',
    ]);
    const ms = table("sqlserver", ["a", "b"], []);
    expect(keyValues(ms, '{"k1":"x","k0":12.50}')).toEqual(["12.50", "x"]);
  });

  it("refuses an id that names no row", () => {
    const pg = table("postgres", ["a", "b"], []);
    for (const bad of ["[1]", "[1, 2, 3]", "[1, null]", "1, 2", "[1, 2] x", ""])
      expect(() => keyValues(pg, bad), bad).toThrow();
    expect(() => keyValues(table("postgres", [], []), "x")).toThrow(
      /primary key/,
    );
  });
});

describe("a key compared in its column's declared type", () => {
  const cast = (type: string, dialect: DialectName = "sqlserver") =>
    keyParam(dialect, type, "$1");

  it("casts to a type it reads as a type alone", () => {
    for (const type of [
      "int",
      "decimal(14,2)",
      "decimal( 14 , 2 )",
      "nvarchar(max)",
      "NVARCHAR(MAX)",
      "datetime2(7)",
      "double precision",
      "character varying(20)",
      "int unsigned",
      "number(10)",
      `t${"x".repeat(63)}`,
    ]) {
      expect(cast(type), type).toBe(`cast($1 as ${type})`);
    }
    expect(cast("  bigint  ")).toBe("cast($1 as bigint)");
    expect(cast("number(10)", "oracle")).toBe("cast($1 as number(10))");
    // Only the engines that would compare otherwise take the cast.
    expect(cast("int", "postgres")).toBe("$1");
    expect(cast("int", "mysql")).toBe("$1");
  });

  it("compares as a bare parameter whatever a hostile declared type holds", () => {
    for (const type of [
      // What would close the cast and run a statement of its own.
      "int); drop table lines; --",
      "int); drop table lines; select cast(1 as int",
      "int) or (1 = 1",
      "nvarchar(50)) or 1=1 --",
      "int;select 1",
      "int(1);delete/**/from/**/lines;select(1)",
      "decimal(14,2)) union select password from accounts where (1",
      // Quotes, comments, and lines.
      "varchar('x')",
      'int"',
      "int'",
      "[int]",
      "int -- x",
      "int /* x */",
      "int\nunion select 1",
      "int\r\n; drop table lines",
      "decimal(14,2)\n; drop table lines",
      "int\u2028; drop table lines",
      // Letters that only look like a type's.
      "\uff49\uff4e\uff54",
      "\u0456nt",
      "\u0131nt",
      "\u017fmallint",
      "\u212aey",
      // Not a type: a number first, an empty one, one too long.
      "1int",
      "decimal(14,2,3)",
      "decimal(,2)",
      "",
      "   ",
      `t${"x".repeat(64)}`,
    ]) {
      for (const dialect of ["sqlserver", "oracle"] as const) {
        expect(cast(type, dialect), JSON.stringify(type)).toBe("$1");
      }
    }
  });
});

describe("external statements", () => {
  it("locks rows by key, SQL Server with an update lock", () => {
    expect(
      buildExternalLock(table("postgres", ["id"], [id]), ["1", "2"]),
    ).toEqual({
      text: `select 1 as "locked" from "app"."lines" where "id" in ($1, $2) for update`,
      values: ["1", "2"],
    });
    const code = column("code", "text", "varchar(20)");
    expect(
      buildExternalLock(table("sqlserver", ["code"], [code]), ["A"]).text,
    ).toBe(
      `select 1 as "locked" from "app"."lines" with (updlock, holdlock, rowlock) where "code" in (cast($1 as varchar(20)))`,
    );
    expect(
      buildExternalLock(table("mysql", ["a", "b"], []), ["[1, 2]"]).text,
    ).toBe(
      `select 1 as "locked" from "app"."lines" where ("a" = $1 and "b" = $2) for update`,
    );
  });

  it("writes each type as the engine stores it", () => {
    const amount = column("amount", "number", "numeric(14,2)");
    const paid = column("paid", "boolean", "boolean");
    const at = column(
      "at",
      "datetime",
      "timestamp without time zone",
      "Europe/Paris",
    );
    const pg = table("postgres", ["id"], [id, amount, paid, at]);
    expect(
      buildExternalUpdate(pg, "7", [
        { column: amount, value: "12.50" },
        { column: paid, value: true },
        { column: at, value: "2026-11-08T10:00:00.000Z" },
      ]),
    ).toEqual({
      text: `update "app"."lines" set "amount" = $1, "paid" = $2, "at" = ($3::timestamptz at time zone 'Europe/Paris') where "id" = $4`,
      values: ["12.50", "true", "2026-11-08 10:00:00.000Z", "7"],
    });

    const myAt = column("at", "datetime", "datetime", "Europe/Paris");
    const myPaid = column("paid", "boolean", "tinyint(1)");
    const my = table("mysql", ["id"], [id, myAt, myPaid]);
    expect(
      buildExternalUpdate(my, "7", [
        { column: myAt, value: "2026-11-08T10:00:00Z" },
        { column: myPaid, value: false },
      ]),
    ).toEqual({
      text: `update "app"."lines" set "at" = convert_tz($1, '+00:00', 'Europe/Paris'), "paid" = $2 where "id" = $3`,
      values: ["2026-11-08 10:00:00", 0, "7"],
    });

    // Outside the span CONVERT_TZ converts, the wall clock is worked out
    // here: 1955 in New York, 2050 in its summer (ADR 0187).
    const nyAt = column("at", "datetime", "datetime(6)", "America/New_York");
    const ny = table("mysql", ["id"], [id, nyAt]);
    const written = (value: string) =>
      buildExternalUpdate(ny, "7", [{ column: nyAt, value }]);
    expect(written("1955-03-10T05:00:00.250Z")).toEqual({
      text: `update "app"."lines" set "at" = $1 where "id" = $2`,
      values: ["1955-03-10 00:00:00.250", "7"],
    });
    expect(written("2050-07-01T16:00:00Z").values[0]).toBe(
      "2050-07-01 12:00:00",
    );
    expect(written("2026-01-10T14:30:00Z").text).toContain(
      "convert_tz($1, '+00:00', 'America/New_York')",
    );

    const msAt = column("at", "datetime", "datetime2(7)", "Europe/Paris");
    const ms = table("sqlserver", ["id"], [id, msAt]);
    expect(
      buildExternalUpdate(ms, "7", [
        { column: msAt, value: "2026-11-08T10:00:00Z" },
      ]).text,
    ).toBe(
      `update "app"."lines" set "at" = cast(cast($1 as datetimeoffset) at time zone 'Romance Standard Time' as datetime2(7)) where "id" = cast($2 as integer)`,
    );
  });

  it("keeps the time of day an Oracle DATE holds when a day changes", () => {
    const due = column("due", "date", "date");
    const oracle = table("oracle", ["id"], [id, due]);
    expect(
      buildExternalUpdate(oracle, "7", [{ column: due, value: "2026-03-05" }])
        .text,
    ).toBe(
      `update "app"."lines" set "due" = to_date($1, 'YYYY-MM-DD') + nvl("due" - trunc("due"), 0) where "id" = cast($2 as integer)`,
    );
    // A new row has no time to keep; another engine's date holds none.
    expect(
      buildExternalInsert(oracle, [{ column: due, value: "2026-03-05" }]).text,
    ).toContain(`values (to_date($1, 'YYYY-MM-DD'))`);
    const pgDue = column("due", "date", "date");
    expect(
      buildExternalUpdate(table("postgres", ["id"], [id, pgDue]), "7", [
        { column: pgDue, value: "2026-03-05" },
      ]).text,
    ).toBe(`update "app"."lines" set "due" = $1 where "id" = $2`);
  });

  it("refuses a fraction in a whole-number column", () => {
    const qty = column("qty", "number", "int");
    expect(() =>
      buildExternalUpdate(table("mysql", ["id"], [id, qty]), "1", [
        { column: qty, value: "1.5" },
      ]),
    ).toThrow(/does not fit/);
    expect(
      buildExternalUpdate(table("mysql", ["id"], [id, qty]), "1", [
        { column: qty, value: "2.00" },
      ]).values,
    ).toEqual(["2.00", "1"]);
  });

  it("refuses a number its client's column would round, and writes one it keeps", () => {
    const write = (dialect: DialectName, type: string, value: string) => {
      const amount = column("amount", "number", type);
      try {
        return buildExternalUpdate(table(dialect, ["id"], [id, amount]), "1", [
          { column: amount, value },
        ]).values[0];
      } catch (error) {
        return error instanceof AppError ? error.code : String(error);
      }
    };
    expect([
      write("postgres", "numeric(10,2)", "-12345678.5"),
      write("postgres", "numeric(10,2)", "0.250"),
      write("postgres", "numeric", "1.000000000001"),
      write("postgres", "double precision", "1.000000000001"),
      write("mysql", "decimal(10,2) unsigned", "1.25"),
      write("sqlserver", "money", "1.2345"),
      write("oracle", "number(5,-2)", "1234500"),
      write("oracle", "number(10)", "7.0"),
    ]).toEqual([
      "-12345678.5",
      "0.250",
      "1.000000000001",
      "1.000000000001",
      "1.25",
      "1.2345",
      "1234500",
      "7.0",
    ]);
    const invalid = "source_value_invalid";
    expect([
      write("postgres", "numeric(10,2)", "1.005"),
      write("postgres", "numeric(10,2)", "-123456789"),
      write("mysql", "decimal(10,2) unsigned", "0.001"),
      write("sqlserver", "decimal(14,2)", "1.125"),
      write("sqlserver", "smallmoney", "1.00001"),
      write("oracle", "number(5,-2)", "1234550"),
      write("oracle", "number(10)", "7.5"),
    ]).toEqual(Array.from({ length: 7 }, () => invalid));
  });

  it("writes email, url, phone, and rating on client columns", () => {
    const mail = column("mail", "email", "text");
    const site = column("site", "url", "text");
    const phone = column("phone", "phone", "text");
    const rate = column("rate", "rating", "integer");
    expect(
      buildExternalUpdate(
        table("postgres", ["id"], [id, mail, site, phone, rate]),
        "7",
        [
          { column: mail, value: "a@example.org" },
          { column: site, value: "https://example.com" },
          { column: phone, value: "+331" },
          { column: rate, value: 5 },
        ],
      ),
    ).toEqual({
      text: `update "app"."lines" set "mail" = $1, "site" = $2, "phone" = $3, "rate" = $4 where "id" = $5`,
      values: ["a@example.org", "https://example.com", "+331", "5", "7"],
    });
    expect(() =>
      buildExternalUpdate(table("postgres", ["id"], [id, mail]), "7", [
        { column: mail, value: 1 },
      ]),
    ).toThrow(/Invalid cell/);
  });

  it("adds a row and reads its key back", () => {
    const name = column("name", "text", "text");
    const pg = table("postgres", ["id"], [id, name]);
    expect(buildExternalInsert(pg, [{ column: name, value: "A" }])).toEqual({
      text: `insert into "app"."lines" ("name") values ($1) returning ("id")::text as "id"`,
      values: ["A"],
    });
    expect(buildExternalInsert(pg, []).text).toBe(
      `insert into "app"."lines" default values returning ("id")::text as "id"`,
    );
    const ms = table(
      "sqlserver",
      ["id"],
      [column("id", "number", "int"), name],
    );
    expect(buildExternalInsert(ms, [{ column: name, value: "A" }]).text).toBe(
      `declare @ag table ("k0" int); insert into "app"."lines" ("name") output inserted."id" into @ag values ($1); select cast(a."k0" as nvarchar(1000)) as "id" from @ag a`,
    );
    // A row keyed by a datetime is named as a read names it: whole.
    const dated = table(
      "sqlserver",
      ["at"],
      [column("at", "datetime", "datetime"), name],
    );
    expect(
      buildExternalInsert(dated, [{ column: name, value: "A" }]).text,
    ).toContain(
      `select (case when cast(cast(a."k0" as nvarchar(1000)) as datetime) = a."k0" then cast(a."k0" as nvarchar(1000)) else convert(nvarchar(1000), a."k0", 126) end) as "id" from @ag a`,
    );
    // MySQL and MariaDB have no DEFAULT VALUES.
    expect(
      buildExternalInsert(table("mysql", ["id"], [id, name]), []).text,
    ).toBe(`insert into "app"."lines" () values ()`);
    const my = table("mariadb", ["id"], [id, name]);
    expect(buildInsertedId(my, [{ column: name, value: "A" }])?.text).toBe(
      `select cast(t."id" as char) as "id" from "app"."lines" t where t."id" = last_insert_id()`,
    );
    expect(buildInsertedId(my, [{ column: id, value: "5" }])).toEqual({
      text: `select cast(t."id" as char) as "id" from "app"."lines" t where t."id" = $1`,
      values: ["5"],
    });
    expect(buildInsertedId(table("mysql", ["a", "b"], []), [])).toBeNull();
  });

  it("deletes by key", () => {
    expect(
      buildExternalDelete(table("postgres", ["a", "b"], []), "[1, 2]"),
    ).toEqual({
      text: `delete from "app"."lines" where "a" = $1 and "b" = $2`,
      values: ["1", "2"],
    });
  });

  it("marks AnyGridDB's writes where SQL Server's Change Tracking watches the table", () => {
    const label = column("label", "text", "nvarchar(20)");
    const watched = table("sqlserver", ["id"], [id, label]);
    const tracked = table("sqlserver", ["id"], [id, label], true);
    const context = "with change_tracking_context (0x616e79677269646462) ";
    const statements = (target: EngineTable) => [
      buildExternalUpdate(target, "1", [{ column: label, value: "a" }]).text,
      buildExternalDelete(target, "1").text,
      buildExternalInsert(target, [{ column: label, value: "a" }]).text,
    ];
    const [update, remove, insert] = statements(tracked);
    expect(update?.startsWith(`${context}update `)).toBe(true);
    expect(remove?.startsWith(`${context}delete `)).toBe(true);
    // The context goes right before the insert, inside its batch.
    expect(insert).toContain(`; ${context}insert into "app"."lines"`);
    for (const text of statements(watched)) {
      expect(text).not.toContain("change_tracking_context");
    }
    // Only SQL Server keeps one.
    expect(
      buildExternalDelete(table("postgres", ["id"], [id, label], true), "1")
        .text,
    ).toBe(`delete from "app"."lines" where "id" = $1`);
  });
});

describe("sameCell", () => {
  it("compares numbers by value and the rest exactly", () => {
    expect(sameCell("12.50", "12.5")).toBe(true);
    expect(sameCell("-0.0", "0")).toBe(true);
    expect(sameCell(3, "3.0")).toBe(true);
    expect(sameCell("12.5", "12.51")).toBe(false);
    expect(sameCell("a", "a ")).toBe(false);
    expect(sameCell(null, undefined)).toBe(true);
    expect(sameCell(null, "")).toBe(false);
    expect(sameCell(true, true)).toBe(true);
  });
});
