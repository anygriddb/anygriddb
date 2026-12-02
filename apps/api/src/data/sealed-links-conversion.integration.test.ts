/**
 * Migration 0180 (ADR 0180): a junction made before it held the links of a
 * sealed row by the application alone. Each one there takes the trigger a
 * new one is made with.
 */
import { AppError } from "@anygriddb/core";
import { migrateDb } from "@anygriddb/db";
import { sql } from "kysely";
import { describe, expect, it } from "vitest";
import { withAudit } from "./audit-context.js";
import { catalogBefore } from "./catalog-before.test-helpers.js";
import { loadEngine } from "./engine.js";
import { addRelation } from "./relations.js";
import { insertBase, insertTable } from "./schema-ops.js";

describe("a junction made before the database held a sealed row's links", () => {
  it("holds them once upgraded", async () => {
    const { db, pool, close } = await catalogBefore("0180");
    try {
      const { rows } = await sql<{ id: string }>`
        insert into users (email, display_name)
        values ('ada@example.org', 'Ada') returning id
      `.execute(db);
      const ada = rows[0]?.id ?? "";
      const base = await insertBase(db, ada, { name: "Work" });
      const table = async (name: string) => {
        const { id } = await insertTable(db, ada, {
          baseId: base.id,
          name,
          columns: [
            { name: "title", label: "Title", fieldType: "text" as const },
          ],
        });
        const { physicalName } = await db
          .selectFrom("dataTables")
          .select("physicalName")
          .where("id", "=", id)
          .executeTakeFirstOrThrow();
        // Written by hand, as that version did: its queue is not there.
        const rowId = await withAudit(
          db,
          { userId: ada, tableId: id },
          async (tx) => {
            const added = await sql<{ id: string }>`
            insert into ${sql.table(physicalName)} (title) values (${name})
            returning id
          `.execute(tx);
            return added.rows[0]?.id ?? "";
          },
        );
        return { id, physicalName, rowId };
      };
      const [letters, tags] = [await table("Letters"), await table("Tags")];
      await addRelation(db, ada, {
        tableId: letters.id,
        targetTableId: tags.id,
        name: "tags",
        label: "Tags",
        kind: "many_to_many",
      });
      const { engine } = await loadEngine(db, letters.id, () => true);
      const junction = engine.table.columns.find((item) => item.name === "tags")
        ?.relation?.junction;
      if (!junction) throw new Error("no junction");
      await withAudit(db, { userId: ada, tableId: letters.id }, (tx) =>
        sql`
          insert into ${sql.table(junction)} (left_id, right_id)
          values (${letters.rowId}, ${tags.rowId})
        `.execute(tx),
      );
      for (const [action, status] of [
        ["submit", "submitted"],
        ["lock", "locked"],
      ] as const) {
        await withAudit(
          db,
          { userId: ada, tableId: letters.id, action },
          (tx) =>
            sql`
            update ${sql.table(letters.physicalName)} set ag_status = ${status}
             where id = ${letters.rowId}
          `.execute(tx),
        );
      }
      const unlink = () =>
        withAudit(db, { userId: ada, tableId: letters.id }, (tx) =>
          sql`delete from ${sql.table(junction)}`.execute(tx),
        );
      const held = async () =>
        unlink().then(
          () => "taken",
          (error: unknown) =>
            error instanceof AppError ? error.code : String(error),
        );
      // Before it, nothing but the application said no: tried, and undone.
      await db
        .transaction()
        .execute(async (tx) => {
          await sql`
            select set_config('anygrid.user_id', ${ada}, true),
              set_config('anygrid.table_id', ${letters.id}, true)
          `.execute(tx);
          const { numAffectedRows } = await sql`
            delete from ${sql.table(junction)}
          `.execute(tx);
          expect(numAffectedRows).toBe(1n);
          throw new Error("undone");
        })
        .catch((error: unknown) => {
          if (!(error instanceof Error && error.message === "undone")) {
            throw error;
          }
        });
      await migrateDb(pool);
      const triggers = await sql<{ name: string }>`
        select tgname as name from pg_trigger
         where tgrelid = ${junction}::regclass and not tgisinternal
         order by 1
      `.execute(db);
      expect(triggers.rows.map((row) => row.name)).toEqual([
        "ag_hold_links_delete",
        "ag_hold_links_insert",
        "ag_hold_links_update",
      ]);
      expect(await held()).toBe("row_locked");
    } finally {
      await close();
    }
  });
});
