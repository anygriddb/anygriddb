/**
 * A large native table's total read from PostgreSQL's statistics (ADR
 * 0005), against a real database: taken before the table grew, they may
 * say fewer rows than a page has already passed. The total said is never
 * below the rows read up to the end of the page.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import { withAudit } from "./audit-context.js";
import { loadEngine } from "./engine.js";
import { readPage } from "./rows.js";
import { insertBase, insertTable } from "./schema-ops.js";

const suffix = randomBytes(6).toString("hex");

describe("the estimated total of a large table", () => {
  let db: Database;
  let asOwner: Database;
  let close: (() => Promise<void>) | undefined;
  let owner = "";
  let tableId = "";
  let physical = "";

  async function grow(from: number, to: number) {
    await withAudit(db, { userId: owner, tableId, source: "web" }, (tx) =>
      sql
        .raw(
          `insert into "${physical}" ("k") select 'k' || i from generate_series(${String(from + 1)}, ${String(to)}) i`,
        )
        .execute(tx),
    );
  }

  async function page(offset: number, exact = false) {
    const { engine } = await loadEngine(db, tableId, () => true);
    return readPage(db, engine, { offset, limit: 100 }, { total: true, exact });
  }

  beforeAll(async () => {
    const created = await createTestDatabase("estimated_total");
    db = created.db;
    asOwner = created.owner.db;
    close = created.close;
    owner = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.org`, displayName: "Olive" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const baseId = (await insertBase(db, owner, { name: "Stock" })).id;
    tableId = (
      await insertTable(db, owner, {
        baseId,
        name: "Items",
        columns: [{ name: "k", label: "K", fieldType: "text" }],
      })
    ).id;
    physical = (
      await db
        .selectFrom("dataTables")
        .select("physicalName")
        .where("id", "=", tableId)
        .executeTakeFirstOrThrow()
    ).physicalName;
    // Statistics taken at 10,500 rows, then left as they are while the
    // table grows: autovacuum would otherwise catch up within a minute.
    await sql
      .raw(`alter table "${physical}" set (autovacuum_enabled = false)`)
      .execute(asOwner);
    await grow(0, 10_500);
    await sql.raw(`analyze "${physical}"`).execute(asOwner);
    await grow(10_500, 12_000);
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("says at least the rows a page has reached, past stale statistics", async () => {
    const first = await page(0);
    expect(first.totalEstimated).toBe(true);
    expect(first.total).toBeLessThan(12_000);
    const last = await page(11_900);
    expect(last.rows).toHaveLength(100);
    expect(last).toMatchObject({ total: 12_000, totalEstimated: true });
  });

  it("counts exactly when asked, whatever the statistics say", async () => {
    expect(await page(0, true)).toMatchObject({
      total: 12_000,
      totalEstimated: false,
    });
  });
});
