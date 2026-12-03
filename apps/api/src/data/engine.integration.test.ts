/**
 * The engines of several tables read in one go give what each table's own
 * read gives, and refuse a table the catalog no longer holds.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import { loadEngine, loadEngines } from "./engine.js";
import { addRelation } from "./relations.js";
import { insertBase, insertTable } from "./schema-ops.js";
import { trashTable } from "./trash.js";

const suffix = randomBytes(6).toString("hex");

describe("the engines of several tables", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let ownerId = "";
  const ids: Record<"orders" | "people" | "notes" | "gone", string> = {
    orders: "",
    people: "",
    notes: "",
    gone: "",
  };

  beforeAll(async () => {
    const created = await createTestDatabase("load_engines");
    db = created.db;
    close = created.close;
    ownerId = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.org`, displayName: "Owner" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const base = await insertBase(db, ownerId, { name: `Engines ${suffix}` });
    for (const name of ["orders", "people", "notes", "gone"] as const) {
      ids[name] = (
        await insertTable(db, ownerId, {
          baseId: base.id,
          name,
          columns: [{ name: "title", label: "Title", fieldType: "text" }],
        })
      ).id;
    }
    await addRelation(db, ownerId, {
      tableId: ids.orders,
      label: "Buyer",
      kind: "many_to_many",
      targetTableId: ids.people,
      twoWay: true,
      inverseLabel: "Orders",
    });
    const gone = await db
      .selectFrom("dataTables")
      .selectAll()
      .where("id", "=", ids.gone)
      .executeTakeFirstOrThrow();
    await trashTable(db, ownerId, gone);
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("gives each table the engine its own read gives", async () => {
    const asked = [ids.orders, ids.people, ids.notes];
    const { engineOf, rows } = await loadEngines(db, asked, () => true);
    expect(rows.tables.map((table) => table.id).sort()).toEqual(
      [...asked].sort(),
    );
    for (const tableId of asked) {
      const { engine } = await loadEngine(db, tableId, () => true);
      const shared = engineOf(tableId);
      expect(shared.table).toEqual(engine.table);
      // Every table its own read reaches through links is there too.
      for (const [id, reached] of engine.tables) {
        expect(shared.tables.get(id)).toEqual(reached);
      }
    }
    const buyer = engineOf(ids.orders).table.columns.find(
      (column) => column.label === "Buyer",
    );
    expect(buyer?.relation?.targetTableId).toBe(ids.people);
  });

  it("refuses a table in the trash, or one it was not asked for", async () => {
    const { engineOf } = await loadEngines(
      db,
      [ids.orders, ids.gone],
      () => true,
    );
    expect(() => engineOf(ids.gone)).toThrow(
      expect.objectContaining({ code: "unknown_table" }),
    );
    expect(() => engineOf(ids.notes)).toThrow(
      expect.objectContaining({ code: "unknown_table" }),
    );
    expect(engineOf(ids.orders).table.id).toBe(ids.orders);
  });
});
