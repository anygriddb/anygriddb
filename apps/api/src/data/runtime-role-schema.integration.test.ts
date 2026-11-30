/**
 * The rights given to the application's role at each start, in a database
 * where someone else made things beside AnyGridDB's: a view for a report,
 * a table, a sequence, a function. The role that owns the tables is no
 * superuser here, as under Compose: it can give no right on them.
 */
import { randomBytes } from "node:crypto";
import { createDb, grantRuntimeRole, migrateDb } from "@anygriddb/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { migrateQueue } from "../queue/worker.js";
import { RUNTIME_ROLE } from "../test-database.js";

const suffix = randomBytes(6).toString("hex");
const owner = `owner_${suffix}`;
const database = `beside_${suffix}`;

describe("the rights given at each start", () => {
  let admin: pg.Client;
  let store: ReturnType<typeof createDb> | undefined;

  /** The one value an expression has, asked by the superuser. */
  async function ask(expression: string): Promise<unknown> {
    const { rows } = await admin.query<{ value: unknown }>(
      `select (${expression}) as value`,
    );
    return rows[0]?.value;
  }

  beforeAll(async () => {
    const adminUrl = new URL(inject("adminUrl"));
    const server = new pg.Client({ connectionString: adminUrl.toString() });
    await server.connect();
    try {
      await server.query(
        `create role ${owner} login password '${owner}' nosuperuser`,
      );
      await server.query(`create database ${database} owner ${owner}`);
    } finally {
      await server.end();
    }
    adminUrl.pathname = `/${database}`;
    admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`alter schema public owner to ${owner}`);

    const ownerUrl = new URL(adminUrl);
    ownerUrl.username = owner;
    ownerUrl.password = owner;
    store = createDb(ownerUrl.toString());
    await migrateDb(store.pool);
    const quiet = () => undefined;
    await migrateQueue(ownerUrl.toString(), {
      error: quiet,
      warn: quiet,
      info: quiet,
      debug: quiet,
    });
    for (const statement of [
      "create view report as select 1 as n",
      "create table notes_of_theirs (n integer)",
      "create sequence counter_of_theirs",
      "create function of_theirs() returns integer language sql as 'select 1'",
      "revoke execute on function of_theirs() from public",
    ]) {
      await admin.query(statement);
    }
  }, 120_000);

  afterAll(async () => {
    await store?.close();
    await admin.end();
  });

  it("are given on the owner's own, whatever else the schema holds", async () => {
    if (!store) throw new Error("no store");
    // Twice: as two starts in a row do.
    await grantRuntimeRole(store.pool, RUNTIME_ROLE);
    await grantRuntimeRole(store.pool, RUNTIME_ROLE);

    const may = (right: string, what: string) =>
      ask(
        `has_table_privilege('${RUNTIME_ROLE}', 'public.${what}', '${right}')`,
      );
    expect(await may("INSERT", "users")).toBe(true);
    expect(await may("DELETE", "data_tables")).toBe(true);
    // What a trail keeps is still taken back.
    expect(await may("INSERT", "audit_events")).toBe(true);
    expect(await may("DELETE", "audit_events")).toBe(false);
    expect(
      await ask(
        `has_function_privilege('${RUNTIME_ROLE}', 'ag_drop_table(text)', 'EXECUTE')`,
      ),
    ).toBe(true);
    // Every sequence of the owner's, if it has any: a `case` is read in
    // its order, where conditions side by side may not be.
    expect(
      await ask(
        `select coalesce(bool_and(case when c.relkind = 'S' then has_sequence_privilege('${RUNTIME_ROLE}', c.oid, 'USAGE') else true end), true) from pg_class c where c.relnamespace = 'public'::regnamespace and pg_get_userbyid(c.relowner) = '${owner}'`,
      ),
    ).toBe(true);
  });

  it("are given on nothing someone else made", async () => {
    for (const name of ["report", "notes_of_theirs"]) {
      expect(
        await ask(
          `has_table_privilege('${RUNTIME_ROLE}', 'public.${name}', 'SELECT')`,
        ),
        name,
      ).toBe(false);
    }
    expect(
      await ask(
        `has_sequence_privilege('${RUNTIME_ROLE}', 'public.counter_of_theirs', 'USAGE')`,
      ),
    ).toBe(false);
    expect(
      await ask(
        `has_function_privilege('${RUNTIME_ROLE}', 'public.of_theirs()', 'EXECUTE')`,
      ),
    ).toBe(false);
  });
});
