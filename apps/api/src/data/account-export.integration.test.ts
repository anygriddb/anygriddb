/**
 * An account's data as a file (ROADMAP #32), against a real database: it
 * holds no cell value, no comment's text and no secret, names the fields
 * a write changed, says when a list is cut, and its job leaves an event
 * on the sign-in trail.
 */
import { giveInstanceRole } from "../auth/instance-roles.test-helpers.js";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareCodeUnits } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sqlArray } from "../auth/delegated.js";
import { createApiToken } from "../auth/tokens.js";
import { DiskStore } from "../files/index.js";
import { jobRunners } from "../job-runners.js";
import type { JobRow } from "../jobs.js";
import { insertNativeBatch } from "../services/rows.js";
import { unnoted } from "../jobs.test-helpers.js";
import { createTestDatabase } from "../test-database.js";
import { runActing } from "./acting-context.js";
import { withAudit } from "./audit-context.js";
import { addComment } from "./comments.js";
import { loadEngine } from "./engine.js";
import {
  ACCOUNT_COLUMNS,
  accountDataSummary,
  writeAccountDataFile,
} from "./account-export.js";
import { insertBase, insertTable } from "./schema-ops.js";

const suffix = randomBytes(6).toString("hex");

describe("an account's data export", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let adminId = "";
  let personId = "";
  let tableId = "";
  let baseId = "";
  let files: DiskStore;
  let folder = "";
  let firstRowId = "";

  beforeAll(async () => {
    const created = await createTestDatabase("account_export");
    db = created.db;
    close = created.close;
    const people = await db
      .insertInto("users")
      .values([
        {
          email: `admin-${suffix}@example.org`,
          displayName: "Admin",
        },
        { email: `person-${suffix}@example.org`, displayName: "Leaving" },
      ])
      .returning(["id", "email"])
      .execute();
    adminId = people[0]?.id ?? "";
    await giveInstanceRole(db, adminId);
    personId = people[1]?.id ?? "";
    const base = await insertBase(db, personId, {
      name: `Solo ${suffix}`,
    });
    baseId = base.id;
    const table = await insertTable(db, personId, {
      baseId,
      name: "Notes",
      columns: [{ name: "title", label: "Title", fieldType: "text" }],
    });
    tableId = table.id;
    const { engine } = await loadEngine(db, table.id, () => true);
    const physical = await db
      .selectFrom("dataTables")
      .select("physicalName")
      .where("id", "=", table.id)
      .executeTakeFirstOrThrow();
    const [rowId] = await insertNativeBatch(
      db,
      engine,
      {
        userId: personId,
        tableId: table.id,
        physicalName: physical.physicalName,
        baseId,
        reason: null,
        source: "web",
      },
      [
        { title: "secret cell value" },
        { title: "another secret" },
        { title: "a third one" },
      ],
    );
    firstRowId = rowId ?? "";
    await addComment(db, {
      tableId,
      rowId: rowId ?? "",
      authorId: personId,
      body: "a comment they wrote",
    });
    await createApiToken(db, personId, "Leaving token");
    folder = await mkdtemp(join(tmpdir(), "anygriddb-account-"));
    files = new DiskStore(folder);
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("summarises counts and recent events without cell values", async () => {
    const summary = await accountDataSummary(db, personId);
    expect(summary.writes).toBeGreaterThan(0);
    expect(summary.comments).toBe(1);
    expect(summary.recentWrites.length).toBeGreaterThan(0);
    expect(JSON.stringify(summary)).not.toContain("secret cell value");
  });

  it("writes the file without a cell's value, a comment's text, or a secret", async () => {
    const path = join(folder, "account.json");
    const written = await writeAccountDataFile(db, personId, path);
    expect(written.counts.comments).toBe(1);
    expect(written.counts.writes).toBeGreaterThan(0);
    const text = await readFile(path, "utf8");
    expect(text).toContain(`person-${suffix}@example.org`);
    expect(text).toContain(baseId);
    // What was typed in the base stays there.
    expect(text).not.toContain("secret cell value");
    expect(text).not.toContain("another secret");
    expect(text).not.toContain("a comment they wrote");
    expect(text).not.toMatch(/old_?value|new_?value/i);
    expect(text).not.toMatch(/tokenHash|ciphertext|passwordHash/i);
    const parsed = JSON.parse(text) as {
      excludes: string[];
      memberships: { bases: Array<{ id: string; role: string }> };
      accesses: Array<Record<string, unknown>>;
      comments: Array<Record<string, unknown>>;
      writes: Array<{
        action: string;
        tableId: string | null;
        fields: string[];
      }>;
      lists: Record<string, { written: number; complete: boolean }>;
    };
    expect(parsed.excludes).toEqual(
      expect.arrayContaining(["cell values", "comment texts"]),
    );
    expect(parsed.memberships.bases).toContainEqual(
      expect.objectContaining({ id: baseId, role: "owner" }),
    );
    expect(parsed.accesses).toEqual([
      expect.objectContaining({ kind: "api_token", name: "Leaving token" }),
    ]);
    expect(parsed.accesses[0]).not.toHaveProperty("token");
    expect(parsed.accesses[0]).not.toHaveProperty("secretHash");
    // A comment is where and when, not what.
    expect(parsed.comments).toHaveLength(1);
    expect(parsed.comments[0]).toMatchObject({ tableId, tableName: "Notes" });
    expect(parsed.comments[0]).not.toHaveProperty("body");
    // A row made names the field it filled, not every field of the row.
    const rows = parsed.writes.filter(
      (write) => write.tableId === tableId && write.action === "insert",
    );
    expect(rows).toHaveLength(3);
    for (const write of rows) expect(write.fields).toEqual(["title"]);
    expect(parsed.lists).toEqual({
      signIns: { written: written.counts.signIns, complete: true },
      comments: { written: 1, complete: true },
      writes: { written: written.counts.writes, complete: true },
      signatures: { written: 0, complete: true },
      clientWrites: { written: 0, complete: true },
      clientSteps: { written: 0, complete: true },
      automationRuns: { written: 0, complete: true },
      notifications: { written: 0, complete: true },
    });
  });

  it("reads a list page after page, and says when it is cut", async () => {
    const whole = join(folder, "paged.json");
    const all = await writeAccountDataFile(db, personId, whole, undefined, {
      list: 10_000,
      page: 1,
    });
    const paged = JSON.parse(await readFile(whole, "utf8")) as {
      writes: Array<{ id: string }>;
    };
    // One line a page: every line once, none twice.
    expect(paged.writes).toHaveLength(all.counts.writes);
    expect(new Set(paged.writes.map((write) => write.id)).size).toBe(
      all.counts.writes,
    );

    const cut = join(folder, "cut.json");
    const some = await writeAccountDataFile(db, personId, cut, undefined, {
      list: 2,
      page: 5,
    });
    expect(some.counts.writes).toBe(2);
    const parsed = JSON.parse(await readFile(cut, "utf8")) as {
      listLimit: number;
      writes: unknown[];
      lists: Record<string, { written: number; complete: boolean }>;
    };
    expect(parsed.listLimit).toBe(2);
    expect(parsed.writes).toHaveLength(2);
    expect(parsed.lists.writes).toEqual({ written: 2, complete: false });
    // A list shorter than the limit ends where it ends.
    expect(parsed.lists.comments).toEqual({ written: 1, complete: true });
  });

  it("refuses the account every erased person becomes, and one unknown", async () => {
    await expect(
      writeAccountDataFile(
        db,
        "00000000-0000-0000-0000-000000000000",
        join(folder, "none.json"),
      ),
    ).rejects.toThrow("Invalid account");
    await expect(
      accountDataSummary(db, "11111111-1111-4111-8111-111111111111"),
    ).rejects.toThrow("Unknown account");
  });

  it("says, of every column that names an account, where the file holds it or why not", async () => {
    const { rows } = await sql<{ name: string }>`
      select cl.relname || '.' || a.attname as name
        from pg_constraint co
        join pg_class cl on cl.oid = co.conrelid
        join pg_attribute a
          on a.attrelid = co.conrelid and a.attnum = any (co.conkey)
       where co.contype = 'f' and co.confrelid = 'public.users'::regclass
    `.execute(db);
    // A column added that names an account, or one gone, changes this.
    expect(rows.map((row) => row.name).sort(compareCodeUnits)).toEqual(
      Object.keys(ACCOUNT_COLUMNS).sort(compareCodeUnits),
    );
    const path = join(folder, "keys.json");
    await writeAccountDataFile(db, personId, path);
    const keys = Object.keys(
      JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>,
    );
    for (const [column, use] of Object.entries(ACCOUNT_COLUMNS)) {
      if ("in" in use) expect(keys, column).toContain(use.in);
    }
  });

  it("holds what the account is, what it chose, and what was done in its name", async () => {
    await giveInstanceRole(db, personId, "auditor");
    const asAdmin = { userId: adminId, source: "test" };
    await withAudit(db, asAdmin, async (tx) => {
      await tx
        .insertInto("personAttributes")
        .values({ key: "dept", label: "Department" })
        .execute();
      await tx
        .insertInto("accountAttributes")
        .values({
          userId: personId,
          key: "dept",
          values: sqlArray(["Research"], "text"),
        })
        .execute();
      await tx
        .insertInto("views")
        .values({ tableId, name: "Mine", viewType: "grid", ownerId: personId })
        .execute();
      await tx
        .insertInto("automations")
        .values({
          tableId,
          name: "Tick",
          trigger: { type: "button" },
          actions: [],
          createdBy: personId,
        })
        .execute();
    });
    // A change an administrator makes acting as them (ADR 0091).
    await runActing({ actorId: adminId, personId }, () =>
      withAudit(db, { userId: adminId, source: "web" }, (tx) =>
        tx
          .insertInto("views")
          .values({ tableId, name: "Made for them", viewType: "grid" })
          .execute(),
      ),
    );
    const automation = await db
      .selectFrom("automations")
      .select("id")
      .where("name", "=", "Tick")
      .executeTakeFirstOrThrow();
    const attribution = await db
      .selectFrom("attributions")
      .select("id")
      .where("userId", "=", personId)
      .where("scope", "=", "base")
      .executeTakeFirstOrThrow();
    const review = await db
      .insertInto("accessReviews")
      .values({
        name: "Quarter",
        administration: false,
        dueAt: new Date(Date.now() + 86_400_000),
        startedBy: adminId,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("accessReviewLines")
      .values({
        reviewId: review.id,
        attributionId: attribution.id,
        place: 0,
        scope: "base",
        userId: personId,
        role: "owner",
        baseId,
        baseName: `Solo ${suffix}`,
      })
      .execute();
    await db
      .insertInto("ssoIdentities")
      .values({
        userId: personId,
        provider: "oidc",
        issuer: "https://id.example.org",
        subject: "subject-1",
      })
      .execute();
    await db
      .insertInto("rowSignatures")
      .values({
        userId: personId,
        tableId,
        recordId: firstRowId,
        displayName: "Leaving",
        meaning: "Approved",
      })
      .execute();
    await db
      .insertInto("automationRuns")
      .values({
        automationId: automation.id,
        trigger: "button",
        status: "success",
        triggeredBy: personId,
      })
      .execute();
    await db
      .insertInto("notifications")
      .values({ userId: personId, kind: "access_review", tableId })
      .execute();
    await db.insertInto("pins").values({ userId: personId, baseId }).execute();
    await db
      .insertInto("notificationMutes")
      .values({ userId: personId, baseId, tableId })
      .execute();
    await db
      .insertInto("emergencyAccess")
      .values({
        userId: personId,
        baseId,
        reason: "A request of theirs",
        expiresAt: new Date(Date.now() + 3_600_000),
      })
      .execute();

    // A comment of someone else's that they resolved.
    const other = await addComment(db, {
      tableId,
      rowId: firstRowId,
      authorId: adminId,
      body: "a comment of the administrator",
    });
    await db
      .updateTable("comments")
      .set({ resolvedBy: personId, resolvedAt: new Date() })
      .where("id", "=", other.id)
      .execute();

    const path = join(folder, "whole.json");
    await writeAccountDataFile(db, personId, path);
    const file = JSON.parse(await readFile(path, "utf8")) as Record<
      string,
      unknown
    > & {
      memberships: { administration: unknown[] };
      writes: Array<{ byAdministratorActing: boolean; action: string }>;
      comments: Array<{ asAuthor: boolean }>;
      preferences: Record<string, unknown[]>;
    };
    expect({
      administration: file.memberships.administration,
      attributes: file.attributes,
      signInLinks: file.signInLinks,
      emergencyAccess: file.emergencyAccess,
      accessReviews: file.accessReviews,
      signatures: file.signatures,
      automationRuns: file.automationRuns,
      notifications: file.notifications,
      pins: file.preferences.pins,
      mutes: file.preferences.mutes,
      views: file.preferences.views,
      actedAs: file.writes.filter((write) => write.byAdministratorActing),
      resolved: file.comments.filter((comment) => !comment.asAuthor),
    }).toEqual({
      administration: [expect.objectContaining({ role: "auditor" })],
      attributes: [
        expect.objectContaining({
          key: "dept",
          label: "Department",
          values: ["Research"],
        }),
      ],
      signInLinks: [
        expect.objectContaining({ provider: "oidc", subject: "subject-1" }),
      ],
      emergencyAccess: [
        expect.objectContaining({ baseId, reason: "A request of theirs" }),
      ],
      accessReviews: [
        expect.objectContaining({
          review: "Quarter",
          role: "owner",
          asSubject: true,
          asReviewer: false,
        }),
      ],
      signatures: [
        expect.objectContaining({
          tableId,
          recordId: firstRowId,
          meaning: "Approved",
        }),
      ],
      automationRuns: [
        expect.objectContaining({ automationName: "Tick", status: "success" }),
      ],
      notifications: [
        expect.objectContaining({ kind: "access_review", tableId }),
      ],
      pins: [expect.objectContaining({ baseId })],
      mutes: [expect.objectContaining({ tableId })],
      views: [expect.objectContaining({ name: "Mine", tableId })],
      actedAs: [expect.objectContaining({ action: "catalog" })],
      resolved: [
        expect.objectContaining({
          asAuthor: false,
          resolvedAt: expect.any(String),
        }),
      ],
    });
  });

  it("runs as a job, and leaves the export on the sign-in trail", async () => {
    const runners = jobRunners({
      db,
      bus: { publish: async () => undefined } as never,
      files,
      log: () => undefined,
    });
    const job = {
      id: "00000000-0000-4000-8000-0000000000d1",
      userId: adminId,
      input: { userId: personId },
    } as JobRow;
    const done = await runners.account_export({
      job,
      making: unnoted,
      progress: async () => {},
    });
    expect(done.fileKey).toBeTruthy();
    expect(done.result).toMatchObject({ format: "json" });
    const event = await db
      .selectFrom("authEvents")
      .select(["action", "userId", "actorId"])
      .where("action", "=", "account_data_exported")
      .where("userId", "=", personId)
      .executeTakeFirst();
    expect(event).toMatchObject({
      action: "account_data_exported",
      userId: personId,
      actorId: adminId,
    });
  });
});
