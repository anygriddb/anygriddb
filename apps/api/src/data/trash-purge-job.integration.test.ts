/**
 * The trash's purge past an item it cannot remove. The one here is a
 * table that a view made outside AnyGridDB reads: PostgreSQL refuses to
 * drop it, as a source that is away refuses what it holds.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DiskStore } from "../files/index.js";
import { jobRunners } from "../job-runners.js";
import { type JobRow, runJob } from "../jobs.js";
import { recordingBus } from "../realtime/recording-bus.test-helpers.js";
import { createTestDatabase } from "../test-database.js";
import { withAudit } from "./audit-context.js";
import { insertBase, insertTable } from "./schema-ops.js";
import { trashBase, trashTable } from "./trash.js";

const suffix = randomBytes(6).toString("hex");
const DAY_MS = 86_400_000;

describe("a purge of the trash with an item that cannot go", () => {
  let db: Database;
  let ownerDb: Database;
  let close: (() => Promise<void>) | undefined;
  let files: DiskStore;
  let owner = "";
  let baseId = "";
  let logged: string[] = [];

  beforeAll(async () => {
    const created = await createTestDatabase("purge_job");
    db = created.db;
    ownerDb = created.owner.db;
    close = created.close;
    files = new DiskStore(await mkdtemp(join(tmpdir(), "ag-purge-job-")));
    const person = await db
      .insertInto("users")
      .values({ email: `owner-${suffix}@example.com`, displayName: "Owner" })
      .returning("id")
      .executeTakeFirstOrThrow();
    owner = person.id;
    baseId = (await insertBase(db, owner, { name: "Purge" })).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  beforeEach(() => {
    logged = [];
  });

  const audited = { userId: "", source: "web" };

  async function trashedTable(deletedAt = new Date()) {
    const { id } = await insertTable(db, owner, {
      baseId,
      name: `T ${randomBytes(4).toString("hex")}`,
      columns: [{ name: "label", label: "Label", fieldType: "text" }],
    });
    const table = await db
      .selectFrom("dataTables")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    await trashTable(db, owner, table);
    await withAudit(db, { ...audited, userId: owner }, (tx) =>
      tx
        .updateTable("dataTables")
        .set({ deletedAt })
        .where("id", "=", id)
        .execute(),
    );
    return table;
  }

  /** A view made by the database's owner reads the table; answers its drop. */
  async function readElsewhere(physical: string) {
    const view = `report_${randomBytes(4).toString("hex")}`;
    await sql`create view ${sql.table(view)} as select * from ${sql.table(physical)}`.execute(
      ownerDb,
    );
    return () => sql`drop view ${sql.table(view)}`.execute(ownerDb);
  }

  const tableLeft = async (id: string) =>
    (await db
      .selectFrom("dataTables")
      .select("id")
      .where("id", "=", id)
      .executeTakeFirst()) !== undefined;

  async function purge(userId: string | null, input: object) {
    const job: JobRow = await db
      .insertInto("jobs")
      .values({
        kind: "trash_purge",
        userId,
        input: JSON.stringify(input),
        status: "running",
        attempts: 1,
        startedAt: new Date(),
        leaseUntil: new Date(Date.now() + 60_000),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const { bus } = recordingBus();
    const log = (_error: unknown, message: string) => {
      logged.push(message);
    };
    const runners = jobRunners({ db, bus, files, log });
    return runJob(
      { db, bus, files, log },
      job,
      runners.trash_purge,
      new AbortController().signal,
    );
  }

  it("removes the rest each night, restore points included, and says it failed", async () => {
    const old = new Date(Date.now() - 60 * DAY_MS);
    const held = await trashedTable(old);
    const dropReport = await readElsewhere(held.physicalName);
    const after = await trashedTable(old);
    const base = (await insertBase(db, owner, { name: "Gone" })).id;
    await trashBase(db, owner, base);
    await withAudit(db, { ...audited, userId: owner }, async (tx) => {
      await tx
        .updateTable("bases")
        .set({ deletedAt: old })
        .where("id", "=", base)
        .execute();
      await tx
        .insertInto("restorePoints")
        .values({
          baseId,
          createdBy: owner,
          createdAt: old,
          expiresAt: new Date(Date.now() - DAY_MS),
          fileKey: `restore-${suffix}`,
          size: "1",
          rows: "0",
          files: 0,
        })
        .execute();
    });

    const done = await purge(null, { due: true });
    expect(done).toMatchObject({ status: "failed", result: { purged: 2 } });
    expect(logged).toContain("trash item not purged");
    expect(await tableLeft(held.id)).toBe(true);
    expect(await tableLeft(after.id)).toBe(false);
    expect(
      await db
        .selectFrom("bases")
        .select("id")
        .where("id", "=", base)
        .executeTakeFirst(),
    ).toBeUndefined();
    expect(
      await db
        .selectFrom("restorePoints")
        .select("id")
        .where("baseId", "=", baseId)
        .execute(),
    ).toEqual([]);

    // Once nothing holds it, the next night takes it.
    await dropReport();
    await withAudit(db, { userId: owner, source: "purge" }, (tx) =>
      tx
        .updateTable("dataTables")
        .set({ purgeStartedAt: old })
        .where("id", "=", held.id)
        .execute(),
    );
    expect(await purge(null, { due: true })).toMatchObject({
      status: "done",
      result: { purged: 1 },
    });
    expect(await tableLeft(held.id)).toBe(false);
  });

  it("removes the rest of what a person empties, and says it failed", async () => {
    const held = await trashedTable();
    await readElsewhere(held.physicalName);
    const after = await trashedTable();
    const done = await purge(owner, {
      baseId,
      items: [
        { kind: "table", id: held.id },
        { kind: "table", id: after.id },
      ],
    });
    expect(done).toMatchObject({ status: "failed", result: { purged: 1 } });
    expect(await tableLeft(held.id)).toBe(true);
    expect(await tableLeft(after.id)).toBe(false);
  });
});
