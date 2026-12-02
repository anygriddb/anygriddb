/**
 * A client's source with a read replica: what decides a write, a seal or
 * a write's outcome is read from the primary, which the replica may not
 * have caught up with; a page still reads the replica.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { giveInstanceRole } from "../auth/instance-roles.test-helpers.js";
import { keyRing } from "../auth/key-ring.js";
import { loadEngine } from "../data/engine.js";
import { readByIds } from "../data/rows.js";
import { addColumn, insertBase } from "../data/schema-ops.js";
import {
  changeStatus,
  loadRowScope,
  type RowScope,
  updateRows,
} from "../services/rows.js";
import { createTestDatabase } from "../test-database.js";
import { exposeTables, setTableWrites } from "./expose.js";
import { setSourcePools, SourcePools } from "./pools.js";
import { loadEnrichmentValues } from "./enrichment-values.js";
import { createSource } from "./sources.js";
import { checkSeals } from "./statuses.js";
import { settleExternalWrites } from "./writes.js";

const settings = { allows: () => true, allowedHosts: [], allowPlaintext: true };

describe("a client's source read from a replica", () => {
  const key = keyRing(randomBytes(32));
  const url = new URL(inject("adminUrl"));
  const admin = new pg.Client({ connectionString: url.href });
  const suffix = randomBytes(4).toString("hex");
  const name = `ledger_${suffix}`;
  const role = `ledger_writer_${suffix}`;
  const at = (database: string) =>
    new pg.Client({
      connectionString: Object.assign(new URL(url), {
        pathname: `/${database}`,
      }).href,
    });
  const primary = at(name);
  const replica = at(`${name}_replica`);
  let db: Database;
  const services = () => ({
    db,
    bus: { publish: () => Promise.resolve() } as never,
    log: () => undefined,
  });
  let close: (() => Promise<void>) | undefined;
  let pools: SourcePools | undefined;
  let tableId = "";
  let note = "";
  let label = "";
  let scope: RowScope;

  beforeAll(async () => {
    await admin.connect();
    await admin.query(`create role ${role} login password 'writerpass'`);
    // The replica has not caught up: row 2 as it was, row 3 not yet there.
    for (const [client, rows] of [
      [
        primary,
        "(1, 'Ready', 10), (2, 'Signed off', 20), (3, 'New', 30), (4, 'Open', 40)",
      ],
      [replica, "(1, 'Ready', 10), (2, 'Draft copy', 2), (4, 'Open', 40)"],
    ] as const) {
      await admin.query(
        `create database ${client === primary ? name : `${name}_replica`}`,
      );
      await client.connect();
      await client.query(
        [
          "create table entries (id int primary key, label text, amount numeric(10, 2))",
          `insert into entries values ${rows}`,
          `grant select, update on entries to ${role}`,
        ].join("; "),
      );
    }
    const control = await createTestDatabase("primary-reads");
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
      name: "Ledger",
      engine: "postgres",
      host: url.hostname,
      port: Number(url.port),
      database: name,
      username: role,
      password: "writerpass",
      tlsCa: null,
      allowPlaintext: true,
      connectionLimit: 4,
      queryTimeoutMs: 15_000,
      timeZone: "UTC",
      replicaHost: url.hostname,
      replicaPort: Number(url.port),
      replicaDatabase: `${name}_replica`,
    });
    pools = new SourcePools({ db, key, settings, log: () => undefined });
    setSourcePools(pools);
    const base = await insertBase(db, actor, { name: "Ledger" });
    const { tableIds } = await exposeTables(deps, actor, {
      sourceId: source.id,
      baseId: base.id,
      tables: [{ schema: "public", name: "entries" }],
    });
    tableId = tableIds[0] ?? "";
    await setTableWrites(deps, actor, {
      tableId,
      update: true,
      insert: false,
      delete: false,
    });
    // Without a side schema, a field of its own is kept here (ADR 0046).
    note = (
      await addColumn(db, actor, tableId, { label: "Note", fieldType: "text" })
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
    label =
      scope.engine.table.columns.find(
        (column) => column.physical?.name === "label",
      )?.name ?? "";
  });

  afterAll(async () => {
    setSourcePools(undefined);
    await pools?.close();
    await close?.();
    await primary.end();
    await replica.end();
    for (const database of [name, `${name}_replica`]) {
      await admin.query(`drop database if exists ${database} with (force)`);
    }
    await admin.query(`drop role if exists ${role}`);
    await admin.end();
  });

  const owner = () => ({ ...scope, role: "owner" as const });

  const state = (rowId: string) =>
    db
      .selectFrom("externalStatuses")
      .select(["status", "sealed", "drift"])
      .where("tableId", "=", tableId)
      .where("rowId", "=", rowId)
      .executeTakeFirst();

  const lock = async (rowId: string) => {
    await changeStatus(services(), owner(), rowId, "submitted", {
      source: "web",
    });
    await changeStatus(services(), owner(), rowId, "locked", { source: "web" });
  };

  it("reads a page from the replica", async () => {
    const { engine } = await loadEngine(db, tableId, () => true);
    const rows = await readByIds(db, engine, ["2", "3"], "UTC", [label]);
    expect(rows.map((row) => [row.id, row[label]])).toEqual([
      ["2", "Draft copy"],
    ]);
  });

  it("writes a kept field of a row the replica does not hold yet", async () => {
    await updateRows(
      services(),
      scope,
      [{ rowId: "3", values: { [note]: "Checked" } }],
      { source: "web" },
    );
    const kept = await loadEnrichmentValues(db, tableId, ["3"]);
    expect(Object.values(kept.get("3") ?? {})).toEqual(["Checked"]);
  });

  it("seals the values the primary holds", async () => {
    await lock("2");
    const sealed = await state("2");
    expect(sealed?.status).toBe("locked");
    expect(JSON.stringify(sealed?.sealed)).toContain("Signed off");
    expect(JSON.stringify(sealed?.sealed)).not.toContain("Draft copy");
  });

  it("checks a seal against the primary", async () => {
    const deps = {
      db: db,
      log: () => undefined,
      notify: () => Promise.resolve(),
    };
    await lock("1");
    await checkSeals(deps, { tableId, rowIds: ["1"] });
    expect((await state("1"))?.drift ?? null).toBeNull();
    // Changed on the primary; the replica has not seen it.
    await primary.query("update entries set amount = 11 where id = 1");
    await checkSeals(deps, { tableId, rowIds: ["1"] });
    expect((await state("1"))?.drift).toMatchObject({
      fields: [expect.any(String)],
    });
  });

  it("confirms a write the replica has not caught up with", async () => {
    await updateRows(
      services(),
      scope,
      [{ rowId: "4", values: { [label]: "Paid" } }],
      {
        source: "web",
      },
    );
    const { id } = await db
      .selectFrom("externalWrites")
      .select("id")
      .where("tableId", "=", tableId)
      .where("rowId", "=", "4")
      .executeTakeFirstOrThrow();
    await settleExternalWrites(db, () => undefined);
    const steps = await db
      .selectFrom("externalWriteSteps")
      .select("step")
      .where("writeId", "=", id)
      .execute();
    expect(steps.map((row) => row.step)).toContain("confirmed");
    expect(steps.map((row) => row.step)).not.toContain("abandoned");
  });
});
