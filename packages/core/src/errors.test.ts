import { describe, expect, it } from "vitest";
import {
  AppError,
  ERROR_CODES,
  ERRORS,
  invalidInputFromZod,
  isErrorCode,
  namedRefusal,
  publicError,
  SIGN_ON_REFUSALS,
  signOnRefusal,
} from "./errors";

describe("public errors", () => {
  it("joins the detail to the English message, and keeps the cause", () => {
    const cause = new Error("pg: relation missing");
    const error = new AppError("unknown_column", "prix", { cause });
    expect(error.message).toBe("Unknown column: prix");
    expect(error.status).toBe(400);
    expect(error.cause).toBe(cause);
    expect(new AppError("invalid_import", { cause }).message).toBe(
      "Invalid import",
    );
    expect(new AppError("row_locked").status).toBe(409);
  });

  it("tells a client the code and detail, and nothing of an internal error", () => {
    expect(publicError(new AppError("unknown_field", "Prix"))).toEqual({
      code: "unknown_field",
      detail: "Prix",
      message: "Unknown field: Prix",
    });
    expect(publicError(new Error("ECONNREFUSED 10.0.0.3:5432"))).toEqual({
      code: "internal_error",
      message: "Internal error",
    });
  });

  it("gives every code one message and a status a client can act on", () => {
    const messages = ERROR_CODES.map((code) => ERRORS[code][1]);
    expect(new Set(messages).size).toBe(messages.length);
    for (const code of ERROR_CODES) {
      expect(code).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
      // 499 is for the logs alone: its client has gone and reads nothing.
      // 507: a disk with no room left, which waits for its operator.
      expect([
        400, 401, 403, 404, 409, 412, 413, 429, 499, 500, 503, 507,
      ]).toContain(ERRORS[code][0]);
    }
    expect(isErrorCode("unknown_table")).toBe(true);
    expect(isErrorCode("toString")).toBe(false);
  });
});

describe("signOnRefusal", () => {
  it("names what a person can act on", () => {
    for (const code of SIGN_ON_REFUSALS) {
      expect(signOnRefusal(new AppError(code))).toBe(code);
    }
  });

  it("says nothing more of any other failure", () => {
    expect(signOnRefusal(new AppError("invalid_credentials"))).toBe(
      "sso_refused",
    );
    expect(signOnRefusal(new Error("a provider's own words"))).toBe(
      "sso_refused",
    );
    expect(signOnRefusal(undefined)).toBe("sso_refused");
  });
});

describe("a schema's refusal that names its error", () => {
  it("is told as that error, and one that names none or a code unknown as nothing", () => {
    const refusal = (params?: unknown) =>
      Object.assign(new Error("refused"), {
        issues: [{ code: "custom", message: "", params }],
      });
    expect(namedRefusal(refusal({ code: "invalid_filter" }))?.code).toBe(
      "invalid_filter",
    );
    expect(namedRefusal(refusal())).toBeUndefined();
    expect(namedRefusal(refusal({ code: "no_such_code" }))).toBeUndefined();
    expect(namedRefusal("invalid_filter")).toBeUndefined();
  });
});

describe("invalidInputFromZod", () => {
  it("names the first issue's path, and stays bare without one", () => {
    const withPath = Object.assign(new Error("refused"), {
      issues: [{ path: ["items", 0, "fn"], message: "too big" }],
    });
    expect(invalidInputFromZod(withPath)).toMatchObject({
      code: "invalid_input",
      detail: "items.0.fn",
    });
    expect(invalidInputFromZod(withPath).message).toBe(
      "Invalid input: items.0.fn",
    );
    expect(invalidInputFromZod(new Error("plain"))).toMatchObject({
      code: "invalid_input",
      detail: undefined,
    });
    expect(
      invalidInputFromZod(
        Object.assign(new Error("refused"), { issues: [{ path: [] }] }),
      ).detail,
    ).toBeUndefined();
  });

  it("stops before a step that is the caller's own text", () => {
    const refused = (path: unknown[]) =>
      invalidInputFromZod(
        Object.assign(new Error("refused"), { issues: [{ path }] }),
      ).detail;
    expect(refused(["values", "line\nforged", "x"])).toBe("values");
    expect(refused(["values", "a".repeat(65)])).toBe("values");
    expect(refused(["<script>"])).toBeUndefined();
    expect(refused(["values", "amount_2", 3])).toBe("values.amount_2.3");
  });
});
