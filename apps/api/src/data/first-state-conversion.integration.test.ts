/**
 * Migration 0172 (ADR 0124): a table whose circuit began with a state
 * other than the shipped one refused every new row. It takes them again,
 * in that state; a table on the shipped circuit starts where it did.
 */
import { migrateDb } from "@anygriddb/db";
import { sql } from "kysely";
import { describe, expect, it } from "vitest";
import { withAudit } from "./audit-context.js";
import { catalogBefore } from "./catalog-before.test-helpers.js";
import { insertBase, insertTable } from "./schema-ops.js";

describe("tables whose circuit began with another state", () => {
  it("take new rows again, in that state", async () => {
    const { db, pool, close } = await catalogBefore("0170");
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
        return db
          .selectFrom("dataTables")
          .select(["id", "physicalName"])
          .where("id", "=", id)
          .executeTakeFirstOrThrow();
      };
      const [drawn, shipped] = [await table("Drawn"), await table("Shipped")];
      const circuit = {
        name: "Work",
        states: [
          {
            key: "todo",
            label: "To do",
            initial: true,
            writable: true,
            writableFields: null,
            delete: true,
            seal: false,
          },
        ],
        steps: [],
      };
      await withAudit(db, { userId: ada, tableId: drawn.id }, (tx) =>
        sql`
          select ag_save_status_circuit(
            ${drawn.id}::uuid, ${JSON.stringify(circuit)}::jsonb, '{}'::jsonb)
        `.execute(tx),
      );
      const add = (to: { id: string; physicalName: string }) =>
        withAudit(db, { userId: ada, tableId: to.id }, async (tx) => {
          const added = await sql<{ status: string }>`
            insert into ${sql.table(to.physicalName)} (title) values ('A')
            returning ag_status as status
          `.execute(tx);
          return added.rows[0]?.status;
        });
      await expect(add(drawn)).rejects.toMatchObject({
        code: "invalid_status",
      });

      await migrateDb(pool);

      expect(await add(drawn)).toBe("todo");
      expect(await add(shipped)).toBe("draft");
    } finally {
      await close();
    }
  }, 120_000);
});
