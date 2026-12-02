/**
 * A write to a client's table holds none of AnyGridDB's connections while
 * the client's database works on it: as many writes to a slow client as
 * the pool has connections leave the instance answering, and a field kept
 * in AnyGridDB's database is locked only while the client's part commits.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { AppError, type CellValue } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { giveInstanceRole } from "../auth/instance-roles.test-helpers.js";
import { keyRing } from "../auth/key-ring.js";
import { addColumn, insertBase } from "../data/schema-ops.js";
import { loadRowScope, type RowScope, updateRows } from "../services/rows.js";
import { createTestDatabase } from "../test-database.js";
import { loadEnrichmentValues } from "./enrichment-values.js";
import { exposeTables, setTableWrites } from "./expose.js";
import { setSourcePools, SourcePools } from "./pools.js";
import { createSource } from "./sources.js";

const settings = { allows: () => true, allowedHosts: [], allowPlaintext: true };

describe("a write to a client's table", () => {
  const key = keyRing(randomBytes(32));
  const admin = new pg.Client({ connectionString: inject("adminUrl") });
  const suffix = randomBytes(4).toString("hex");
  const name = `shop_${suffix}`;
  const role = `shop_writer_${suffix}`;
  const url = new URL(inject("adminUrl"));
  // The client's database as its own administrator sees it.
  const client = new pg.Client({
    connectionString: Object.assign(new URL(url), { pathname: `/${name}` })
      .href,
  });
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let pools: SourcePools | undefined;
  let tableId = "";
  let score = "";
  let scope: RowScope;

  beforeAll(async () => {
    await admin.connect();
    await admin.query(`create database ${name}`);
    await admin.query(`create role ${role} login password 'writerpass'`);
    await client.connect();
    await client.query(
      [
        "create table orders (id int primary key, note text)",
        "insert into orders select g, 'first' from generate_series(1, 20) g",
        // How long the client's database takes over each row it changes.
        "create table pace (seconds float not null)",
        "insert into pace values (0)",
        "create function slow() returns trigger language plpgsql as $$ begin perform pg_sleep((select seconds from pace)); return new; end $$",
        "create trigger slow before update on orders for each row execute function slow()",
        `grant select, update on orders to ${role}`,
        `grant select on pace to ${role}`,
      ].join("; "),
    );
    const control = await createTestDatabase("writes-hold");
    db = control.db;
    close = control.close;
    const actor = (
      await db
        .insertInto("users")
        .values({ email: "admin@example.com", displayName: "Admin" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    await giveInstanceRole(db, actor, "administrator");
    const deps = { db, key, settings };
    const source = await createSource(deps, actor, {
      name: "Shop",
      engine: "postgres",
      host: url.hostname,
      port: Number(url.port),
      database: name,
      username: role,
      password: "writerpass",
      tlsCa: null,
      allowPlaintext: true,
      connectionLimit: 20,
      queryTimeoutMs: 15_000,
      timeZone: "UTC",
    });
    pools = new SourcePools({ db, key, settings, log: () => undefined });
    setSourcePools(pools);
    const base = await insertBase(db, actor, { name: "Shop" });
    const { tableIds } = await exposeTables(deps, actor, {
      sourceId: source.id,
      baseId: base.id,
      tables: [{ schema: "public", name: "orders" }],
    });
    tableId = tableIds[0] ?? "";
    await setTableWrites(deps, actor, {
      tableId,
      update: true,
      insert: false,
      delete: false,
    });
    // Without a side schema, a field of its own is kept here (ADR 0046).
    score = (
      await addColumn(db, actor, tableId, { label: "Score", fieldType: "text" })
    ).name;
    const table = await db
      .selectFrom("dataTables")
      .selectAll()
      .where("id", "=", tableId)
      .executeTakeFirstOrThrow();
    scope = await loadRowScope(
      db,
      {
        userId: actor,
        bindings: [{ role: "owner", scope: "base", scopeId: base.id }],
      },
      table,
    );
  });

  afterAll(async () => {
    setSourcePools(undefined);
    await pools?.close();
    await close?.();
    await client.end();
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.query(`drop role if exists ${role}`);
    await admin.end();
  });

  const write = (rowId: string, values: Record<string, CellValue>) =>
    updateRows(
      {
        db,
        bus: { publish: () => Promise.resolve() } as never,
        log: () => undefined,
      },
      scope,
      [{ rowId, values }],
      { source: "web" },
    );

  /** How long AnyGridDB takes to answer something else, in milliseconds. */
  const answering = async () => {
    const asked = Date.now();
    await db.selectFrom("users").select("id").limit(1).execute();
    return Date.now() - asked;
  };

  const noteOf = async (id: number) =>
    (
      await client.query<{ note: string }>(
        "select note from orders where id = $1",
        [id],
      )
    ).rows[0]?.note;

  const keptOf = async (rowId: string) =>
    Object.values(
      (await loadEnrichmentValues(db, tableId, [rowId])).get(rowId) ?? {},
    );

  /** Runs `body` while the client takes `seconds` over each row it changes. */
  const slowly = async <T>(seconds: number, body: () => Promise<T>) => {
    await client.query("update pace set seconds = $1", [seconds]);
    try {
      return await body();
    } finally {
      await client.query("update pace set seconds = 0");
    }
  };

  it("answers while as many writes as it has connections wait on a slow client", async () => {
    // Every write ends before anything is asserted, so that none outlives
    // its test.
    const { took, outcomes } = await slowly(3, async () => {
      // Ten writes, the pool's size, each on a row of its own.
      const writes = Array.from({ length: 10 }, (_, index) =>
        write(String(index + 1), { note: `second ${String(index)}` }),
      );
      await delay(1000);
      return {
        took: await answering(),
        outcomes: await Promise.allSettled(writes),
      };
    });
    expect(took).toBeLessThan(1500);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(
      Array.from({ length: 10 }, () => "fulfilled"),
    );
    expect(await noteOf(10)).toBe("second 9");
  });

  it("refuses a write whose kept field another write changed while the client worked", async () => {
    const { took, mine } = await slowly(2, async () => {
      const writing = write("11", { note: "mine", [score]: "mine" }).then(
        () => "written",
        (error: unknown) =>
          error instanceof AppError ? error.code : String(error),
      );
      await delay(500);
      // Only the field kept here: it waits on nothing of the client's.
      const asked = Date.now();
      await write("11", { [score]: "theirs" });
      return { took: Date.now() - asked, mine: await writing };
    });
    expect(took).toBeLessThan(1000);
    expect(mine).toBe("source_conflict");
    // The client's row is as it was; the kept field holds the other write.
    expect(await noteOf(11)).toBe("first");
    expect(await keptOf("11")).toEqual(["theirs"]);
  });

  it("writes the client's field and its own together when nothing changed in between", async () => {
    await slowly(1, () => write("12", { note: "both", [score]: "both" }));
    expect(await noteOf(12)).toBe("both");
    expect(await keptOf("12")).toEqual(["both"]);
  });
});
