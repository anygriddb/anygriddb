/**
 * What holds a link of many rows to many is purged like the rest: its
 * junction has no status of its own, and one linked to itself is named
 * by both of its sides.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DiskStore } from "../files/index.js";
import { createTestDatabase } from "../test-database.js";
import { addRelation } from "./relations.js";
import { insertBase, insertTable } from "./schema-ops.js";
import { purgeItem, trashBase, trashColumn, trashTable } from "./trash.js";

const suffix = randomBytes(6).toString("hex");

describe("a purge of what is linked many to many", () => {
  let db: Database;
  let ownerDb: Database;
  let close: (() => Promise<void>) | undefined;
  let files: DiskStore;
  let owner = "";
  const deps = () => ({ db, files, log: () => undefined });

  beforeAll(async () => {
    const created = await createTestDatabase("purge_linked");
    db = created.db;
    ownerDb = created.owner.db;
    close = created.close;
    files = new DiskStore(await mkdtemp(join(tmpdir(), "ag-purge-linked-")));
    owner = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.com`, displayName: "Owner" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  async function base() {
    return (await insertBase(db, owner, { name: "Linked" })).id;
  }

  async function table(baseId: string) {
    const { id } = await insertTable(db, owner, {
      baseId,
      name: `T ${randomBytes(4).toString("hex")}`,
      columns: [{ name: "label", label: "Label", fieldType: "text" }],
    });
    return db
      .selectFrom("dataTables")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  }

  const link = (tableId: string, targetTableId: string, twoWay = true) =>
    addRelation(db, owner, {
      tableId,
      label: "Related",
      kind: "many_to_many",
      targetTableId,
      twoWay,
    });

  const there = async (
    catalog: "bases" | "dataTables" | "dataColumns",
    id: string,
  ) =>
    (await db
      .selectFrom(catalog as "bases")
      .select("id")
      .where("id", "=", id)
      .executeTakeFirst()) !== undefined;

  it("removes the table", async () => {
    const baseId = await base();
    const [gone, kept] = [await table(baseId), await table(baseId)];
    await link(gone.id, kept.id);
    await trashTable(db, owner, gone);
    expect(
      await purgeItem(deps(), { kind: "table", id: gone.id, actorId: owner }),
    ).toBe(true);
    expect(await there("dataTables", gone.id)).toBe(false);
    expect(await there("dataTables", kept.id)).toBe(true);
  });

  it("removes the field", async () => {
    const baseId = await base();
    const [from, to] = [await table(baseId), await table(baseId)];
    const { id, name } = await link(from.id, to.id, false);
    await trashColumn(db, owner, from, name);
    expect(
      await purgeItem(deps(), { kind: "column", id, actorId: owner }),
    ).toBe(true);
    expect(await there("dataColumns", id)).toBe(false);
  });

  it("removes the base, whose table is also linked to itself", async () => {
    const baseId = await base();
    const [one, two] = [await table(baseId), await table(baseId)];
    await link(one.id, two.id);
    await link(one.id, one.id);
    await trashBase(db, owner, baseId);
    expect(
      await purgeItem(deps(), { kind: "base", id: baseId, actorId: owner }),
    ).toBe(true);
    expect(await there("bases", baseId)).toBe(false);
  });

  it("says how many sealed rows it took a link of, by each side's circuit", async () => {
    const baseId = await base();
    const [from, to] = [await table(baseId), await table(baseId)];
    const { id, name } = await link(from.id, to.id, false);
    const { junctionName } = await db
      .selectFrom("relations")
      .select("junctionName")
      .where("fromColumnId", "=", id)
      .executeTakeFirstOrThrow();
    const junction = junctionName ?? "";
    // Three links: a row of `from` sealed by its own circuit, one of `to`
    // locked, and one of rows no state seals.
    await ownerDb.transaction().execute(async (tx) => {
      await sql`select set_config('anygrid.user_id', ${owner}, true)`.execute(
        tx,
      );
      await sql`
        update status_states set seal = true, row_writable = false
         where key = 'submitted' and circuit_id =
           (select c.id from status_circuits c where c.table_id = ${from.id})
      `.execute(tx);
      const side = async (physical: string, states: string[]) => {
        await sql`alter table ${sql.table(physical)} disable trigger user`.execute(
          tx,
        );
        const ids: string[] = [];
        for (const state of states) {
          const { rows } = await sql<{ id: string }>`
            insert into ${sql.table(physical)} (id, ag_status)
            values (gen_random_uuid(), ${state}) returning id
          `.execute(tx);
          ids.push(rows[0]?.id ?? "");
        }
        await sql`alter table ${sql.table(physical)} enable trigger user`.execute(
          tx,
        );
        return ids;
      };
      const lefts = await side(from.physicalName, [
        "submitted",
        "draft",
        "draft",
      ]);
      const rights = await side(to.physicalName, [
        "draft",
        "locked",
        "submitted",
      ]);
      // Linked while sealed, as the rows were made sealed: the junction
      // holds a sealed row's links, which the app gave before the seal.
      await sql`alter table ${sql.table(junction)} disable trigger user`.execute(
        tx,
      );
      for (const [index, left] of lefts.entries()) {
        await sql`
          insert into ${sql.table(junction)} (left_id, right_id)
          values (${left}, ${rights[index]})
        `.execute(tx);
      }
      await sql`alter table ${sql.table(junction)} enable trigger user`.execute(
        tx,
      );
    });
    await trashColumn(db, owner, from, name);
    expect(
      await purgeItem(deps(), { kind: "column", id, actorId: owner }),
    ).toBe(true);
    const { rows } = await sql<{ held: string }>`
      select new_value #>> '{dropped,lockedOrSignedRows}' as held
        from audit_events
       where catalog_table = 'structure'
         and new_value #>> '{dropped,table}' = ${junction}
    `.execute(db);
    expect(rows).toEqual([{ held: "2" }]);
  });
});
