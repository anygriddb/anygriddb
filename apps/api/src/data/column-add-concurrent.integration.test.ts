/**
 * Fields added to one table at once: each moves the fields after its
 * place, one after the other.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import { addColumn, insertBase, insertTable } from "./schema-ops.js";

const suffix = randomBytes(6).toString("hex");

describe("concurrent column adds", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let owner = "";
  let tableId = "";

  beforeAll(async () => {
    const created = await createTestDatabase("column_add_concurrent");
    db = created.db;
    close = created.close;
    owner = (
      await db
        .insertInto("users")
        .values({
          email: `owner-${suffix}@example.com`,
          displayName: "Owner",
        })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const baseId = (await insertBase(db, owner, { name: "Lab" })).id;
    tableId = (
      await insertTable(db, owner, {
        baseId,
        name: "Items",
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      })
    ).id;
  });

  afterAll(async () => {
    await close?.();
  });

  it("inserts many columns before the others at once, each in a place of its own", async () => {
    // Inserted before the last column, each add moves the ones after it:
    // two at once deadlocked on those rows, or missed each other's column
    // and left two in one place.
    const results = await Promise.allSettled(
      Array.from({ length: 16 }, (_, i) =>
        addColumn(
          db,
          owner,
          tableId,
          {
            name: `f_${String(i)}`,
            label: `Field ${String(i)}`,
            fieldType: "text",
          },
          i % 2,
        ),
      ),
    );
    expect(results.filter((result) => result.status === "rejected")).toEqual(
      [],
    );
    const positions = (
      await db
        .selectFrom("dataColumns")
        .select("position")
        .where("tableId", "=", tableId)
        .where("deletedAt", "is", null)
        .orderBy("position")
        .execute()
    ).map((row) => row.position);
    expect(positions).toEqual(positions.map((_, index) => index));
  });
});
