/**
 * A client's source with a read replica: what decides a write, a seal or
 * a write's outcome is read from the primary, which the replica may not
 * have caught up with; a page still reads the replica.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEngine } from "../data/engine.js";
import { readByIds } from "../data/rows.js";
import { changeStatus, updateRows } from "../services/rows.js";
import {
  type ClientSource,
  clientSource,
} from "./client-source.test-helpers.js";
import { loadEnrichmentValues } from "./enrichment-values.js";
import { checkSeals } from "./statuses.js";
import { settleExternalWrites } from "./writes.js";

const TABLE =
  "create table entries (id int primary key, label text, amount numeric(10, 2))";

describe("a client's source read from a replica", () => {
  let source: ClientSource;
  let label = "";

  beforeAll(async () => {
    // The replica has not caught up: row 2 as it was, row 3 not yet there.
    source = await clientSource({
      name: "ledger",
      table: "entries",
      tables: (role) => [
        TABLE,
        "insert into entries values (1, 'Ready', 10), (2, 'Signed off', 20), (3, 'New', 30), (4, 'Open', 40)",
        `grant select, update on entries to ${role}`,
      ],
      replica: (role) => [
        TABLE,
        "insert into entries values (1, 'Ready', 10), (2, 'Draft copy', 2), (4, 'Open', 40)",
        `grant select on entries to ${role}`,
      ],
      writes: { update: true, insert: false, delete: false },
      kept: ["Note"],
    });
    label = source.field("label");
  });

  afterAll(async () => {
    await source.close();
  });

  const state = (rowId: string) =>
    source.db
      .selectFrom("externalStatuses")
      .select(["status", "sealed", "drift"])
      .where("tableId", "=", source.tableId)
      .where("rowId", "=", rowId)
      .executeTakeFirst();

  const lock = async (rowId: string) => {
    const owner = { ...source.scope, role: "owner" as const };
    for (const next of ["submitted", "locked"] as const) {
      await changeStatus(source.services(), owner, rowId, next, {
        source: "web",
      });
    }
  };

  it("reads a page from the replica", async () => {
    const { engine } = await loadEngine(source.db, source.tableId, () => true);
    const rows = await readByIds(source.db, engine, ["2", "3"], "UTC", [label]);
    expect(rows.map((row) => [row.id, row[label]])).toEqual([
      ["2", "Draft copy"],
    ]);
  });

  it("writes a kept field of a row the replica does not hold yet", async () => {
    const [note = ""] = source.kept;
    await updateRows(
      source.services(),
      source.scope,
      [{ rowId: "3", values: { [note]: "Checked" } }],
      { source: "web" },
    );
    const kept = await loadEnrichmentValues(source.db, source.tableId, ["3"]);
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
      db: source.db,
      log: () => undefined,
      notify: () => Promise.resolve(),
    };
    const only = { tableId: source.tableId, rowIds: ["1"] };
    await lock("1");
    await checkSeals(deps, only);
    expect((await state("1"))?.drift ?? null).toBeNull();
    // Changed on the primary; the replica has not seen it.
    await source.client.query("update entries set amount = 11 where id = 1");
    await checkSeals(deps, only);
    expect((await state("1"))?.drift).toMatchObject({
      fields: [expect.any(String)],
    });
  });

  it("confirms a write the replica has not caught up with", async () => {
    await updateRows(
      source.services(),
      source.scope,
      [{ rowId: "4", values: { [label]: "Paid" } }],
      { source: "web" },
    );
    await settleExternalWrites(source.db, () => undefined);
    expect(await source.steps("4")).toEqual(["applied", "confirmed"]);
  });
});
