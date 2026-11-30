import type { Database, DB } from "@anygriddb/db";
import { Kysely, PostgresDialect } from "kysely";

/** A database that fails whatever asks it: for what is decided without one. */
export function unaskedDatabase(): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: () => Promise.reject(new Error("the database was asked")),
    }),
  });
}
