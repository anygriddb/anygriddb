import { describe, expect, it } from "vitest";
import { AppError } from "../errors";
import type {
  DateMode,
  FilterCondition,
  FilterGroup,
  WithinMode,
} from "../filter";
import { MYSQL, POSTGRES, type SqlDialect } from "./dialect";
import { ORACLE } from "./dialect-oracle";
import { SQLSERVER } from "./dialect-sqlserver";
import {
  compileCondition,
  compileFilter,
  compileSearch,
  type ColumnRef,
  type FilterCheck,
} from "./filter-sql";
import { SqlParams } from "./params";

function compile(op: "is" | "is_within", mode: DateMode | WithinMode) {
  const params = new SqlParams();
  const sql = compileCondition(
    {
      params,
      d: POSTGRES,
      tz: params.bind("Europe/Paris"),
      columns: new Map<string, ColumnRef>([
        ["due", { name: "due", kind: "date" }],
      ]),
    },
    { column: "due", op, value: { mode } },
  );
  return { sql, values: params.values };
}

const today = "(now() at time zone $1)::date";
const startOf = (unit: string) => `date_trunc('${unit}', ${today})::date`;
const between = (from: string, to: string) =>
  `(q."due" >= ${from} and q."due" < ${to})`;
/** A month or a year from `from`, as PostgreSQL adds one. */
const after = (from: string, unit: string) =>
  `(${from} + interval '1 ${unit}')::date`;
const before = (from: string, unit: string) =>
  `(${from} - interval '1 ${unit}')::date`;

describe("a date condition's calendar periods, compiled", () => {
  it.each([
    ["this_week", startOf("week"), `(${startOf("week")} + 7)`],
    [
      "last_week",
      `(${startOf("week")} + -7)`,
      `((${startOf("week")} + -7) + 7)`,
    ],
    ["next_week", `(${startOf("week")} + 7)`, `((${startOf("week")} + 7) + 7)`],
    ["this_month", startOf("month"), after(startOf("month"), "month")],
    [
      "last_month",
      before(startOf("month"), "month"),
      after(before(startOf("month"), "month"), "month"),
    ],
    [
      "next_month",
      after(startOf("month"), "month"),
      after(after(startOf("month"), "month"), "month"),
    ],
    ["this_year", startOf("year"), after(startOf("year"), "year")],
    [
      "last_year",
      before(startOf("year"), "year"),
      after(before(startOf("year"), "year"), "year"),
    ],
    [
      "next_year",
      after(startOf("year"), "year"),
      after(after(startOf("year"), "year"), "year"),
    ],
  ] as const)("%s starts and ends where its unit does", (mode, from, to) => {
    expect(compile("is", mode)).toEqual({
      sql: between(from, to),
      values: ["Europe/Paris"],
    });
  });

  it.each(["this_week", "this_month", "this_year"] as const)(
    "within %s compiles to the same period",
    (mode) => {
      expect(compile("is_within", mode).sql).toBe(compile("is", mode).sql);
    },
  );

  it("within next_month is a month from today, not the month after this one", () => {
    expect(compile("is_within", "next_month").sql).not.toBe(
      compile("is", "next_month").sql,
    );
  });
});

describe("a condition whose value its field cannot use", () => {
  const columns = new Map<string, ColumnRef>([
    ["region", { name: "region", kind: "text" }],
    ["amount", { name: "amount", kind: "number" }],
    ["paid", { name: "paid", kind: "boolean" }],
    ["day", { name: "day", kind: "date" }],
    ["tags", { name: "tags", kind: "options" }],
  ]);
  const context = (check?: FilterCheck) => {
    const params = new SqlParams();
    return {
      params,
      d: POSTGRES,
      tz: params.bind("UTC"),
      columns,
      ...(check ? { check } : {}),
    };
  };
  const group = (...conditions: FilterGroup["conditions"]): FilterGroup => ({
    conjunction: "and",
    conditions,
  });
  const north: FilterCondition = { column: "region", op: "is", value: "north" };
  // The cases a row rule was found to keep every row with.
  const blank: FilterCondition[] = [
    { column: "region", op: "is", value: "" },
    { column: "region", op: "is" },
    { column: "tags", op: "has_any_of", value: [] },
    { column: "amount", op: "is_between", value: ["", ""] },
    { column: "day", op: "is", value: { mode: "exact" } },
  ];
  const unheld: FilterCondition[] = [
    { column: "amount", op: "is", value: "abc" },
    { column: "amount", op: "gt", value: "ten" },
    { column: "paid", op: "is", value: "true" },
    { column: "day", op: "is", value: "not a date" },
    { column: "day", op: "is_within", value: { mode: "today" } },
    { column: "region", op: "contains", value: true },
    { column: "amount", op: "is_between", value: ["1", "ten"] },
  ];
  const refusal = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return error instanceof AppError ? [error.code, error.detail] : error;
    }
    return "kept";
  };

  it("is left out of a view's filter, blank or not", () => {
    for (const condition of [...blank, ...unheld]) {
      const sql = compileCondition(context(), condition);
      // A range keeps the end that reads.
      if (condition.op === "is_between" && sql !== null) {
        expect(sql).not.toContain("<=");
      } else {
        expect(sql).toBeNull();
      }
    }
    expect(compileFilter(context(), group(...blank))).toBeNull();
  });

  it("is refused from a request's filter unless it is blank", () => {
    for (const condition of blank) {
      expect(compileCondition(context("values"), condition)).toBeNull();
    }
    for (const condition of unheld) {
      expect(
        refusal(() => compileCondition(context("values"), condition)),
      ).toEqual(["invalid_filter", condition.column]);
    }
    expect(
      compileCondition(context("values"), {
        column: "amount",
        op: "is_between",
        value: ["1", ""],
      }),
    ).toContain(">=");
  });

  it("is refused from a row rule, blank or not, alone or beside a good one", () => {
    for (const condition of [...blank, ...unheld]) {
      expect(
        refusal(() => compileFilter(context("rule"), group(north, condition))),
      ).toEqual(["invalid_filter", condition.column]);
    }
    expect(compileFilter(context("rule"), group(north))).toContain("lower(");
  });

  it("leaves no group of a row rule without a condition", () => {
    expect(refusal(() => compileFilter(context("rule"), group()))).toEqual([
      "invalid_filter",
      undefined,
    ]);
    expect(
      refusal(() =>
        compileFilter(
          context("rule"),
          group(north, { conjunction: "or", conditions: [] }),
        ),
      ),
    ).toEqual(["invalid_filter", undefined]);
    expect(compileFilter(context(), group())).toBeNull();
  });
});

describe("a stored condition its field no longer reads as written", () => {
  const columns = new Map<string, ColumnRef>([
    ["status", { name: "status", kind: "text", options: ["Open", "Done"] }],
    ["tags", { name: "tags", kind: "options", options: ["red", "blue"] }],
    // A client's list of states, on an engine without arrays (ADR 0133).
    [
      "stage",
      { name: "stage", kind: "array", elem: "text", options: ["new", "won"] },
    ],
    // A lookup whose field went: it reads as empty.
    ["owner", { name: "owner", kind: "text", error: "unknown_column" }],
  ]);
  const compileAs = (
    check: FilterCheck | undefined,
    condition: FilterCondition,
    d: SqlDialect = POSTGRES,
  ) => {
    const params = new SqlParams();
    return compileCondition(
      {
        params,
        ...(check ? { check } : {}),
        d,
        tz: params.bind("UTC"),
        columns,
      },
      condition,
    );
  };
  // Each would keep every row once its option is renamed or removed.
  const excluding: Array<[FilterCondition, SqlDialect]> = [
    [{ column: "status", op: "is_not", value: "Secret" }, POSTGRES],
    [{ column: "status", op: "is_not", value: "Secret" }, MYSQL],
    [{ column: "status", op: "is_none_of", value: ["Open", "Secret"] }, MYSQL],
    [{ column: "tags", op: "has_none_of", value: ["secret"] }, POSTGRES],
    [{ column: "stage", op: "has_none_of", value: ["lost"] }, MYSQL],
  ];

  it("is refused when it keeps out an option the field no longer has", () => {
    for (const [condition, d] of excluding) {
      expect(() => compileAs("values", condition, d)).toThrow(
        expect.objectContaining({ code: "invalid_filter" }),
      );
      expect(() => compileAs("rule", condition, d)).toThrow(AppError);
      // Unchecked, a request's own filter is read as it always was.
      expect(compileAs(undefined, condition, d)).toEqual(expect.any(String));
    }
  });

  it("is read when the options it keeps out are the field's, or it keeps fewer rows", () => {
    const kept: FilterCondition[] = [
      { column: "status", op: "is_not", value: "done" },
      { column: "status", op: "is_none_of", value: ["Open"] },
      { column: "tags", op: "has_none_of", value: ["red"] },
      { column: "status", op: "is", value: "Secret" },
      { column: "tags", op: "has_any_of", value: ["secret"] },
    ];
    for (const condition of kept) {
      expect(compileAs("values", condition)).toEqual(expect.any(String));
    }
  });

  it("is refused on a field that can no longer be read, whatever it asks", () => {
    for (const op of ["is_not", "is_empty", "not_contains"] as const) {
      const condition: FilterCondition = { column: "owner", op, value: "ada" };
      expect(() => compileAs("values", condition)).toThrow(
        expect.objectContaining({ code: "invalid_filter" }),
      );
      expect(compileAs(undefined, condition)).toEqual(expect.any(String));
    }
  });
});

describe("a rule's condition on the reader's attribute (ADR 0142)", () => {
  const columns = new Map<string, ColumnRef>([
    ["ward", { name: "ward", kind: "text" }],
    ["teams", { name: "teams", kind: "options" }],
    ["beds", { name: "beds", kind: "number" }],
  ]);
  const compileAs = (
    check: FilterCheck | undefined,
    condition: FilterCondition,
  ) => {
    const params = new SqlParams();
    return compileCondition(
      {
        params,
        ...(check ? { check } : {}),
        d: POSTGRES,
        tz: params.bind("UTC"),
        columns,
      },
      condition,
    );
  };
  const ward = { attribute: "ward" };

  it("keeps no row while it still names the attribute: a reader without a value", () => {
    expect(compileAs("rule", { column: "ward", op: "is", value: ward })).toBe(
      "(1 = 0)",
    );
    expect(
      compileAs("rule", { column: "teams", op: "has_any_of", value: ward }),
    ).toBe("(1 = 0)");
  });

  it("is refused outside a rule, with an operator that keeps rows out, or on a number", () => {
    for (const [check, condition] of [
      ["values", { column: "ward", op: "is", value: ward }],
      [undefined, { column: "ward", op: "is", value: ward }],
      ["rule", { column: "ward", op: "is_not", value: ward }],
      ["rule", { column: "ward", op: "is_none_of", value: ward }],
      ["rule", { column: "teams", op: "has_none_of", value: ward }],
      ["rule", { column: "beds", op: "is", value: ward }],
    ] as const) {
      expect(() => compileAs(check, condition)).toThrow(AppError);
    }
  });
});

describe("a text compared by a part of it", () => {
  const compileText = (
    op: "contains" | "not_contains" | "starts_with" | "ends_with",
    value: string,
  ) => {
    const params = new SqlParams();
    const sql = compileCondition(
      {
        params,
        d: POSTGRES,
        tz: params.bind("UTC"),
        columns: new Map<string, ColumnRef>([
          ["code", { name: "code", kind: "text" }],
        ]),
      },
      { column: "code", op, value },
    );
    return { sql, pattern: params.values.at(-1) };
  };

  it("takes the percent, the underscore and the backslash as themselves", () => {
    expect(compileText("contains", String.raw`50%_off\now`)).toEqual({
      sql: `(q."code" ilike $2 escape '\\')`,
      pattern: String.raw`%50\%\_off\\now%`,
    });
    expect(compileText("not_contains", "a_b").pattern).toBe(String.raw`%a\_b%`);
    // A text without them is the pattern itself.
    expect(compileText("contains", "north").pattern).toBe("%north%");
  });

  it("anchors a start at the start and an end at the end", () => {
    expect(compileText("starts_with", "AB%").pattern).toBe(String.raw`AB\%%`);
    expect(compileText("ends_with", "_01").pattern).toBe(String.raw`%\_01`);
    expect(compileText("starts_with", "north").pattern).toBe("north%");
    expect(compileText("ends_with", "north").pattern).toBe("%north");
  });
});

describe("a bracket in a text compared by a part of it", () => {
  const patternOn = (
    d: SqlDialect,
    op: "contains" | "starts_with" | "ends_with",
    value: string,
  ) => {
    const params = new SqlParams();
    compileCondition(
      {
        params,
        d,
        tz: params.bind("UTC"),
        columns: new Map<string, ColumnRef>([
          ["code", { name: "code", kind: "text" }],
        ]),
      },
      { column: "code", op, value },
    );
    return params.values.at(-1);
  };

  it("is itself on SQL Server, where LIKE reads one as a set of characters", () => {
    expect(patternOn(SQLSERVER, "contains", "[ab]")).toBe(String.raw`%\[ab]%`);
    expect(patternOn(SQLSERVER, "starts_with", "[PUB] 50%")).toBe(
      String.raw`\[PUB] 50\%%`,
    );
    expect(patternOn(SQLSERVER, "ends_with", "x[^y]")).toBe(
      String.raw`%x\[^y]`,
    );
    const params = new SqlParams();
    compileSearch(
      {
        params,
        d: SQLSERVER,
        tz: params.bind("UTC"),
        columns: new Map<string, ColumnRef>([
          ["code", { name: "code", kind: "text" }],
        ]),
      },
      "[1]",
    );
    expect(params.values.at(-1)).toBe(String.raw`%\[1]%`);
  });

  it("stays as it is where LIKE has no set, and Oracle refuses an escape before it", () => {
    for (const d of [POSTGRES, MYSQL, ORACLE]) {
      expect(patternOn(d, "contains", "[ab]"), d.name).toBe("%[ab]%");
    }
  });
});
