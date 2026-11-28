/**
 * An import job that stopped is taken up where it stood (ADR 0149), on a
 * real database and a staged file: the runner notes that it can be, the
 * lines its batches kept, and, run again from that note, writes each line
 * of the file once.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database, JobRow } from "@anygriddb/db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stageImport } from "./data/import-commit.js";
import { insertBase, insertTable } from "./data/schema-ops.js";
import { DiskStore } from "./files/index.js";
import { jobRunners } from "./job-runners.js";
import { jobCanRetry, JobStoppedAfter } from "./jobs.js";
import { createTestDatabase } from "./test-database.js";

const suffix = randomBytes(6).toString("hex");
const LINES = 1_200;

describe("an import job taken up where it stood", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let runners: ReturnType<typeof jobRunners>;
  let job: JobRow;
  let physical = "";

  const reload = () =>
    db
      .selectFrom("jobs")
      .selectAll()
      .where("id", "=", job.id)
      .executeTakeFirstOrThrow();

  beforeAll(async () => {
    const created = await createTestDatabase("import_retry");
    db = created.db;
    close = created.close;
    const files = new DiskStore(await mkdtemp(join(tmpdir(), "import-retry-")));
    const owner = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.org`, displayName: "Olive" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const baseId = (await insertBase(db, owner, { name: "Library" })).id;
    const table = await insertTable(db, owner, {
      baseId,
      name: "Books",
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "n", label: "N", fieldType: "number" },
      ],
    });
    physical = (
      await db
        .selectFrom("dataTables")
        .select("physicalName")
        .where("id", "=", table.id)
        .executeTakeFirstOrThrow()
    ).physicalName;
    const folder = await mkdtemp(join(tmpdir(), "import-retry-file-"));
    const path = join(folder, "books.csv");
    const text = [
      "Title,N",
      ...Array.from(
        { length: LINES },
        (_, index) => `B-${String(index + 1)},${String(index + 1)}`,
      ),
    ].join("\n");
    await writeFile(path, `${text}\n`);
    const importId = await stageImport(db, files, {
      userId: owner,
      filename: "books.csv",
      path,
      size: Buffer.byteLength(text) + 1,
      shape: {
        format: "csv",
        headers: ["Title", "N"],
        delimiter: ",",
        headerLine: 1,
        total: LINES,
      },
    });
    job = await db
      .insertInto("jobs")
      .values({
        kind: "import",
        userId: owner,
        tableId: table.id,
        status: "running",
        attempts: 1,
        input: {
          importId,
          tableId: table.id,
          mapping: [
            { source: 0, column: "title" },
            { source: 1, column: "n" },
          ],
          addOptions: false,
        },
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    runners = jobRunners({
      db,
      bus: { publish: async () => undefined } as never,
      files,
      log: () => undefined,
    });
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("stops after two batches, then goes on from its note, each line once", async () => {
    // The instance stops once two batches are in.
    const stopped = await runners
      .import({
        job,
        progress: async (done) => {
          if (done >= 1_000) throw new Error("the instance stopped");
        },
      })
      .catch((error: unknown) => error);
    expect(stopped).toBeInstanceOf(JobStoppedAfter);
    const after = await reload();
    expect(after.checkpoint).toMatchObject({
      resumable: true,
      lines: { line: 1_001, inserted: 1_000, failed: 0 },
    });
    expect(jobCanRetry({ ...after, status: "failed" })).toBe(true);

    const outcome = await runners.import({
      job: after,
      progress: async () => undefined,
    });
    expect(outcome.result).toMatchObject({ inserted: LINES, failed: 0 });
    const titles = (
      await sql<{ title: string }>`select title from ${sql.table(
        physical,
      )}`.execute(db)
    ).rows.map((row) => row.title);
    expect(titles).toHaveLength(LINES);
    expect(new Set(titles).size).toBe(LINES);
  });
});
