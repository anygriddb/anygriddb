import { createDb, DatabaseUnreachable } from "@anygriddb/db";
import { sql } from "kysely";
import { describe, expect, it, vi } from "vitest";
import { loggedError } from "../logged-error.js";
import {
  databaseFailure,
  rethrowAuditError,
  uniqueViolation,
  violatedUnique,
} from "./pg-error.js";
import { isUniqueViolation } from "./schema-ops.js";

const unique = () =>
  Object.assign(new Error("duplicate key value"), {
    code: "23505",
    constraint: "users_email_unique",
    detail: "Key (email)=(ada@example.com) already exists.",
  });

function thrownBy(error: unknown): unknown {
  try {
    rethrowAuditError(error);
  } catch (thrown) {
    return thrown;
  }
}

describe("PostgreSQL errors", () => {
  it("names the index a unique violation met, through what wraps it", () => {
    expect(violatedUnique(unique())).toBe("users_email_unique");
    expect(
      violatedUnique(new Error("transaction failed", { cause: unique() })),
    ).toBe("users_email_unique");
  });

  it("says a table is converting only when its guard refused", () => {
    expect(
      thrownBy(Object.assign(new Error("Table converting"), { code: "P0001" })),
    ).toMatchObject({ code: "table_converting" });
    // A type mismatch is a fault of the statement, and stays one.
    const mismatch = Object.assign(new Error("column is of type numeric"), {
      code: "42804",
    });
    expect(thrownBy(mismatch)).toBe(mismatch);
  });

  it("names no index for another failure", () => {
    expect(
      violatedUnique(
        Object.assign(new Error("violates foreign key"), {
          code: "23503",
          constraint: "orders_client_fk",
        }),
      ),
    ).toBeUndefined();
    expect(violatedUnique(new Error("boom"))).toBeUndefined();
  });

  it("lets a unique violation through, for the caller that names it", () => {
    const raised = unique();
    expect(thrownBy(raised)).toBe(raised);
    const wrapped = new Error("transaction failed", { cause: raised });
    expect(thrownBy(wrapped)).toBe(wrapped);
    expect(isUniqueViolation(thrownBy(wrapped))).toBe(true);
  });

  it("names what a trigger refused", () => {
    expect(thrownBy(new Error("Row locked"))).toMatchObject({
      code: "row_locked",
    });
    expect(thrownBy(new Error("State holds rows"))).toMatchObject({
      code: "state_holds_rows",
    });
    expect(thrownBy(new Error("Acting gives no role"))).toMatchObject({
      code: "acting_gives_no_role",
    });
  });

  it("makes a unique violation public by its constraint, never its value", () => {
    const duplicate = uniqueViolation(unique());
    expect(duplicate).toMatchObject({
      code: "duplicate_values",
      detail: "users_email_unique",
    });
    expect(uniqueViolation(new Error("other"))).toBeNull();
    // What the log keeps of it: the code and the constraint, no row value.
    expect(loggedError(unique())).toMatchObject({
      code: "23505",
      constraint: "users_email_unique",
    });
    expect(JSON.stringify(loggedError(unique()))).not.toContain("ada@");
  });
});

describe("a database that gives no connection", () => {
  it("is told apart from a statement that failed, through what wraps it", () => {
    const refused = new DatabaseUnreachable(new Error("connect ECONNREFUSED"));
    expect(databaseFailure(refused)?.code).toBe("database_unreachable");
    expect(
      databaseFailure(new Error("transaction failed", { cause: refused }))
        ?.code,
    ).toBe("database_unreachable");
    expect(databaseFailure(unique())).toBeNull();
    expect(
      databaseFailure(
        Object.assign(new Error("terminating connection"), { code: "57P01" }),
      ),
    ).toBeNull();
    expect(databaseFailure(new Error("boom"))).toBeNull();
  });

  it("says a database with no room left on its disk, through what wraps it", () => {
    const full = Object.assign(
      new Error('could not extend file "base/16384/16397"'),
      { code: "53100" },
    );
    const failure = databaseFailure(
      new Error("transaction failed", { cause: full }),
    );
    expect(failure?.code).toBe("database_full");
    expect(failure?.status).toBe(507);
    // What PostgreSQL said stays in the log, as the cause.
    expect(failure?.cause).toBe(full);
    // Out of memory or of connections is another matter.
    expect(
      databaseFailure(
        Object.assign(new Error("out of memory"), { code: "53200" }),
      ),
    ).toBeNull();
  });

  it("is what a query meets when nothing listens, and is counted once", async () => {
    const onUnreachable = vi.fn();
    // Port 9 takes no connection here: refused at once.
    const { db, close } = createDb("postgres://nobody:none@127.0.0.1:9/none", {
      waitMs: 2_000,
      onUnreachable,
    });
    try {
      const failure: unknown = await sql`select 1`.execute(db).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(DatabaseUnreachable);
      expect(onUnreachable).toHaveBeenCalledOnce();
      expect(JSON.stringify(loggedError(failure))).toContain("ECONNREFUSED");
    } finally {
      await close();
    }
  });
});
