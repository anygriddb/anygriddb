import { describe, expect, it } from "vitest";
import {
  checkFormula,
  formatFormula,
  formulaExprSchema,
  formulaReferences,
  formulaTokens,
  parseFormula,
  type FormulaExpr,
} from "./formula";

const refs = [
  { name: "price", label: "Prix TTC" },
  { name: "qty", label: "Quantité" },
  { name: "done", label: "done" },
];

describe("parseFormula", () => {
  it("parses references, precedence, functions, and aliases", () => {
    expect(parseFormula("{Prix TTC} * {Quantité} + 1", refs)).toEqual({
      op: "add",
      left: {
        op: "mul",
        left: { op: "col", name: "price" },
        right: { op: "col", name: "qty" },
      },
      right: { op: "num", value: 1 },
    });
    expect(parseFormula('IF(done, "ok", "")', refs)).toEqual({
      op: "if",
      cond: { op: "col", name: "done" },
      then: { op: "str", value: "ok" },
      else: { op: "str", value: "" },
    });
    expect(parseFormula("concatenate({qty} & 'x')", refs)).toMatchObject({
      op: "call",
      fn: "concat",
    });
    expect(parseFormula("-{qty} >= 2", refs)).toMatchObject({
      op: "gte",
      left: { op: "neg" },
    });
    expect(parseFormula("today()", refs)).toEqual({
      op: "call",
      fn: "today",
      args: [],
    });
    // TRUE() is a function; a bare TRUE stays a literal.
    expect(parseFormula("TRUE()", refs)).toEqual({
      op: "call",
      fn: "true",
      args: [],
    });
    expect(parseFormula("false", refs)).toEqual({ op: "bool", value: false });
    expect(parseFormula("SUBSTR({qty}, 2)", refs)).toMatchObject({
      fn: "mid",
      args: [{ op: "col" }, { op: "num", value: 2 }],
    });
    expect(parseFormula("isNotBlank({qty})", refs)).toMatchObject({
      fn: "is_not_blank",
    });
    expect(parseFormula("TextBefore({qty}, '-')", refs)).toMatchObject({
      fn: "text_before",
    });
    expect(parseFormula("SPLIT({qty}, ',')", refs)).toMatchObject({
      fn: "text_split",
    });
    expect(
      parseFormula("ArraySlice(SPLIT({qty}, ','), 2)", refs),
    ).toMatchObject({ fn: "array_slice" });
    expect(parseFormula("to_now({qty}, 'hours')", refs)).toMatchObject({
      fn: "tonow",
    });
    // A backslash before a letter stays: patterns read as written.
    expect(
      parseFormula('REGEX_MATCH({qty}, "\\d+\\.\\\\")', refs),
    ).toMatchObject({
      fn: "regex_match",
      args: [{ op: "col" }, { op: "str", value: "\\d+\\.\\" }],
    });
    const quoted = parseFormula('"a\\"b\\\\c\\nd"', refs);
    expect(quoted).toEqual({ op: "str", value: 'a"b\\c\nd' });
    expect(parseFormula(formatFormula(quoted, refs), refs)).toEqual(quoted);
  });

  it("rejects unknown fields, functions, arity, and dangling input", () => {
    expect(() => parseFormula("{Missing} + 1", refs)).toThrow(/Unknown field/);
    expect(() => parseFormula("EVAL(1)", refs)).toThrow(/Unknown function/);
    expect(() => parseFormula("ROUND()", refs)).toThrow(/Invalid arguments/);
    expect(() => parseFormula("1 +", refs)).toThrow();
    expect(() => parseFormula("(1", refs)).toThrow(/parenthesis/);
    expect(() => parseFormula("'open", refs)).toThrow(/Unterminated/);
    expect(() => parseFormula("", refs)).toThrow(/Invalid formula/);
  });
});

describe("formatFormula", () => {
  it("round-trips through labels and keeps grouping", () => {
    const source = "({Prix TTC} + 1) * 2";
    const expr = parseFormula(source, refs);
    expect(formatFormula(expr, refs)).toBe("({Prix TTC} + 1) * 2");
    expect(parseFormula(formatFormula(expr, refs), refs)).toEqual(expr);
    expect(formulaReferences(expr)).toEqual(["price"]);
  });
});

describe("the size of a formula", () => {
  /** Ten CONCATs of thirty texts of `length` characters, in one. */
  const concats = (item: string) =>
    `CONCAT(${Array.from({ length: 10 }, () => `CONCAT(${Array.from({ length: 30 }, () => item).join(",")})`).join(",")})`;

  it("takes back the text it writes, the spaces it adds included", () => {
    const written = concats('"aaaaaaaaaa"');
    expect(written.length).toBeLessThanOrEqual(4000);
    const expr = parseFormula(written, refs);
    const formatted = formatFormula(expr, refs);
    expect(formatted.length).toBeGreaterThan(4000);
    expect(parseFormula(formatted, refs)).toEqual(expr);
  });

  it("takes it back once its fields have longer names", () => {
    const expr = parseFormula(concats("{Prix TTC}"), refs);
    // A backslash is written twice: the longest a name of 100 is written.
    const renamed = refs.map((ref, at) => ({
      ...ref,
      label: `${"\\".repeat(99)}${String(at)}`,
    }));
    const formatted = formatFormula(expr, renamed);
    expect(formatted.length).toBeGreaterThan(60_000);
    expect(parseFormula(formatted, renamed)).toEqual(expr);
  });

  it("takes back the longest text a formula writes: 500 parts, names of 128 characters escaped", () => {
    const fields = Array.from({ length: 480 }, (_, at) => ({
      name: `f${String(at)}`,
      label: `${"\\".repeat(124)}${String(at).padStart(4, "0")}`,
    }));
    const expr: FormulaExpr = {
      op: "call",
      fn: "concat",
      args: Array.from({ length: 16 }, (_, group) => ({
        op: "call" as const,
        fn: "concat",
        args: Array.from({ length: 30 }, (_, at) => ({
          op: "col" as const,
          name: `f${String(group * 30 + at)}`,
        })),
      })),
    };
    const formatted = formatFormula(expr, fields);
    expect(formatted.length).toBeGreaterThan(120_000);
    expect(parseFormula(formatted, fields)).toEqual(expr);
  });

  it("counts a formula's own parts, up to 4,000 characters", () => {
    // CONCAT( and four texts in quotes, each after its comma or before ).
    const text = (last: number) =>
      `CONCAT(${[1000, 1000, 1000, last].map((length) => `"${"x".repeat(length)}"`).join(", ")})`;
    expect(parseFormula(text(981), refs)).toMatchObject({ fn: "concat" });
    expect(checkFormula(text(982), refs)?.code).toBe("invalid_formula");
    // Spaces and a field's name are not counted; the text still has an end.
    expect(
      parseFormula(`${" ".repeat(5000)}{Prix TTC}${" ".repeat(5000)}`, refs),
    ).toEqual({ op: "col", name: "price" });
    expect(checkFormula(`1${" ".repeat(300_000)}+ 1`, refs)?.code).toBe(
      "invalid_formula",
    );
  });
});

describe("formulaExprSchema", () => {
  it("accepts stored ASTs and rejects a wrong arity", () => {
    expect(
      formulaExprSchema.safeParse({
        op: "call",
        fn: "abs",
        args: [{ op: "num", value: 1 }],
      }).success,
    ).toBe(true);
    expect(
      formulaExprSchema.safeParse({ op: "call", fn: "abs", args: [] }).success,
    ).toBe(false);
    expect(
      formulaExprSchema.safeParse({ op: "col", name: "Bad Name" }).success,
    ).toBe(false);
  });

  /** What a stored AST is refused for, or "ok". */
  const refusal = (expr: unknown): string => {
    const parsed = formulaExprSchema.safeParse(expr);
    return parsed.success
      ? "ok"
      : parsed.error.issues.map((issue) => issue.message).join("; ");
  };
  const one: FormulaExpr = { op: "num", value: 1 };
  /** `count` nodes, the shallowest tree they make. */
  const tree = (count: number): FormulaExpr => {
    if (count === 1) return one;
    if (count === 2) return { op: "neg", arg: one };
    const left = Math.floor((count - 1) / 2);
    return { op: "add", left: tree(left), right: tree(count - 1 - left) };
  };
  /** A number under `levels` signs: the leaf is that deep. */
  const chain = (levels: number): FormulaExpr =>
    levels === 0 ? one : { op: "neg", arg: chain(levels - 1) };

  it("checks the arity of a call wherever it sits", () => {
    const inside = (args: FormulaExpr[]): FormulaExpr => ({
      op: "if",
      cond: { op: "bool", value: true },
      then: one,
      else: { op: "add", left: one, right: { op: "call", fn: "abs", args } },
    });
    expect(refusal(inside([one]))).toBe("ok");
    expect(refusal(inside([]))).toBe("Invalid arguments: abs");
    expect(refusal(inside([one, one]))).toBe("Invalid arguments: abs");
  });

  it("counts every node and every level, the deepest included", () => {
    expect(refusal(tree(500))).toBe("ok");
    expect(refusal(tree(501))).toBe("Formula too large");
    expect(refusal(chain(40))).toBe("ok");
    expect(refusal(chain(41))).toBe("Formula too large");
  });
});

describe("formula editing", () => {
  const refs = [{ name: "prix", label: "Prix" }];

  it("tokenizes with positions, and marks what it cannot read", () => {
    expect(formulaTokens('round({Prix} * 2, 1) & "€"')).toEqual([
      { kind: "function", from: 0, to: 5 },
      { kind: "punctuation", from: 5, to: 6 },
      { kind: "field", from: 6, to: 12 },
      { kind: "operator", from: 13, to: 14 },
      { kind: "number", from: 15, to: 16 },
      { kind: "punctuation", from: 16, to: 17 },
      { kind: "number", from: 18, to: 19 },
      { kind: "punctuation", from: 19, to: 20 },
      { kind: "operator", from: 21, to: 22 },
      { kind: "string", from: 23, to: 26 },
    ]);
    expect(formulaTokens('1 + "open').at(-1)).toEqual({
      kind: "invalid",
      from: 4,
      to: 9,
    });
  });

  it("places each problem on the text it is about", () => {
    expect(checkFormula("{Prix} * 2", refs)).toBeNull();
    expect(checkFormula("= {Prix} + {Taxe}", refs)).toEqual({
      code: "unknown_field",
      detail: "Taxe",
      from: 11,
      to: 17,
    });
    expect(checkFormula("roud({Prix})", refs)).toMatchObject({
      code: "unknown_function",
      from: 0,
      to: 4,
    });
    expect(checkFormula("round()", refs)).toMatchObject({
      code: "invalid_arguments",
      detail: "round",
      from: 0,
      to: 5,
    });
    expect(checkFormula("({Prix} + 1", refs)).toMatchObject({
      code: "missing_closing_parenthesis",
      from: 11,
      to: 11,
    });
    expect(checkFormula("1 # 2", refs)).toMatchObject({
      code: "unexpected_character",
      detail: "#",
      from: 2,
      to: 3,
    });
  });
});

describe("a number written in a formula", () => {
  const literal = (source: string) => parseFormula(source, []);

  it("keeps the digits a float would round", () => {
    expect(literal("9007199254740993")).toEqual({
      op: "num",
      value: 9007199254740992,
      exact: "9007199254740993",
    });
    expect(literal("-9007199254740993")).toEqual({
      op: "num",
      value: -9007199254740992,
      exact: "-9007199254740993",
    });
    expect(literal("99999999999999.99")).toMatchObject({
      exact: "99999999999999.99",
    });
    expect(formatFormula(literal("9007199254740993"), [])).toBe(
      "9007199254740993",
    );
  });

  it("adds nothing to a number a float holds", () => {
    expect(literal("12.5")).toEqual({ op: "num", value: 12.5 });
  });

  it("still reads a formula saved without the digits", () => {
    expect(
      formulaExprSchema.safeParse({ op: "num", value: 9007199254740992 })
        .success,
    ).toBe(true);
    expect(
      formulaExprSchema.safeParse({ op: "num", value: 1, exact: "abc" })
        .success,
    ).toBe(false);
  });

  it("refuses a number no float holds", () => {
    expect(() => literal("1e999")).toThrow();
  });
});
