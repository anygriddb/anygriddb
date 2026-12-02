import { AppError } from "@anygriddb/core";
import { DatabaseUnreachable } from "@anygriddb/db";

/**
 * A foreign key refused the change: `23503`, or `23001` from PostgreSQL 18
 * on for an ON DELETE / ON UPDATE RESTRICT key.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  const code = postgresCode(error);
  return code === "23503" || code === "23001";
}

export function postgresCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  if ("cause" in error) {
    return postgresCode(error.cause);
  }
  return undefined;
}

function errorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("message" in current && typeof current.message === "string") {
      parts.push(current.message);
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return parts.join("\n");
}

function constraintName(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  if ("constraint" in error && typeof error.constraint === "string") {
    return error.constraint;
  }
  if ("cause" in error) return constraintName(error.cause);
  return undefined;
}

/** The index or constraint a unique violation names, when it is one. */
export function violatedUnique(error: unknown): string | undefined {
  return postgresCode(error) === "23505" ? constraintName(error) : undefined;
}

/**
 * What AnyGridDB's own database did to a request, when a person can be
 * told: it gave no connection (`database_unreachable`), or had no room
 * left on its disk to write (`database_full`, SQLSTATE 53100). Either way
 * nothing was done. What the driver said rides along as its cause, for
 * the log only.
 */
export function databaseFailure(error: unknown): AppError | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    if (current instanceof DatabaseUnreachable) {
      return new AppError("database_unreachable", { cause: current });
    }
    if ("code" in current && current.code === "53100") {
      return new AppError("database_full", { cause: current });
    }
    seen.add(current);
    current = "cause" in current ? current.cause : undefined;
  }
  return null;
}

/**
 * A unique violation as a public error. The constraint name only: the
 * conflicting value stays out of the client and the log.
 */
export function uniqueViolation(error: unknown): AppError | null {
  if (postgresCode(error) !== "23505") return null;
  return new AppError("duplicate_values", constraintName(error));
}

/** Maps trigger failures to the stable messages the HTTP layer already knows. */
export function rethrowAuditError(error: unknown): never {
  // A unique violation goes on as PostgreSQL raised it: each caller names
  // its own (a table, a source, an account that already exists). The one
  // nobody named becomes a public error where the request ends.
  if (postgresCode(error) === "23505") {
    throw error;
  }
  const text = errorText(error);
  if (text.includes("Row locked")) {
    throw new AppError("row_locked", { cause: error });
  }
  if (text.includes("State holds rows")) {
    throw new AppError("state_holds_rows", { cause: error });
  }
  if (text.includes("Acting gives no role")) {
    throw new AppError("acting_gives_no_role", { cause: error });
  }
  if (text.includes("Table converting")) {
    throw new AppError("table_converting", { cause: error });
  }
  if (text.includes("Invalid status")) {
    throw new AppError("invalid_status", { cause: error });
  }
  if (text.includes("Audit context required")) {
    throw new Error("Audit context required", { cause: error });
  }
  if (text.includes("Audit immutable")) {
    throw new Error("Audit immutable", { cause: error });
  }
  throw error;
}
