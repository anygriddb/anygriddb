/**
 * An import job that stopped is taken up where it stood (ADR 0149), on a
 * real database and a staged file: the runner notes whether it can be
 * and, for one that only adds rows, the lines its batches kept; run again
 * from that note, each line of the file is written once. One by key is
 * taken up from its start, until a line with no key adds a row.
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
import { unnoted } from "./jobs.test-helpers.js";
import { createTestDatabase } from "./test-database.js";

const suffix = randomBytes(6).toString("hex");
const LINES = 1_200;
const titles = (blank?: number) =>
  Array.from({ length: LINES }, (_, index) =>
    index + 1 === blank ? "" : `B-${String(index + 1)}`,
  );

describe("an import job taken up where it stood", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let files: DiskStore;
  let runners: ReturnType<typeof jobRunners>;
  let owner = "";
  let baseId = "";

  /** A table of its own, a staged file of its titles, and its job. */
  async function importOf(
    name: string,
    lines: readonly string[],
    keyed: boolean,
  ): Promise<{ job: JobRow; physical: string }> {
    const table = await insertTable(db, owner, {
      baseId,
      name,
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "n", label: "N", fieldType: "number" },
      ],
    });
    const { physicalName } = await db
      .selectFrom("dataTables")
      .select("physicalName")
      .where("id", "=", table.id)
      .executeTakeFirstOrThrow();
    const folder = await mkdtemp(join(tmpdir(), "import-retry-file-"));
    const path = join(folder, `${name}.csv`);
    const text = `${[
      "Title,N",
      ...lines.map((title, index) => `${title},${String(index + 1)}`),
    ].join("\n")}\n`;
    await writeFile(path, text);
    const importId = await stageImport(db, files, {
      userId: owner,
      filename: `${name}.csv`,
      path,
      size: Buffer.byteLength(text),
      shape: {
        format: "csv",
        headers: ["Title", "N"],
        delimiter: ",",
        headerLine: 1,
        total: lines.length,
      },
    });
    const job = await db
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
          ...(keyed ? { upsertSource: 0 } : {}),
        },
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return { job, physical: physicalName };
  }

  /** Runs it until two batches are in, as an instance that stops. */
  const stopAfterTwo = async (job: JobRow) => {
    const stopped = await runners
      .import({
        job,
        making: unnoted,
        progress: async (done) => {
          if (done >= 1_000) throw new Error("the instance stopped");
        },
      })
      .catch((error: unknown) => error);
    expect(stopped).toBeInstanceOf(JobStoppedAfter);
    return db
      .selectFrom("jobs")
      .selectAll()
      .where("id", "=", job.id)
      .executeTakeFirstOrThrow();
  };
  const rowsOf = async (physical: string) =>
    (
      await sql<{ title: string | null }>`select title from ${sql.table(
        physical,
      )}`.execute(db)
    ).rows.map((row) => row.title ?? "");

  beforeAll(async () => {
    const created = await createTestDatabase("import_retry");
    db = created.db;
    close = created.close;
    files = new DiskStore(await mkdtemp(join(tmpdir(), "import-retry-")));
    owner = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.org`, displayName: "Olive" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    baseId = (await insertBase(db, owner, { name: "Library" })).id;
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

  it("goes on after the lines it kept, each line once", async () => {
    const { job, physical } = await importOf("Added", titles(), false);
    const after = await stopAfterTwo(job);
    expect(after.checkpoint).toMatchObject({
      resumable: true,
      lines: { line: 1_001, inserted: 1_000, failed: 0 },
    });
    expect(jobCanRetry({ ...after, status: "failed" })).toBe(true);

    const outcome = await runners.import({
      job: after,
      making: unnoted,
      progress: async () => undefined,
    });
    expect(outcome.result).toMatchObject({ inserted: LINES, failed: 0 });
    const kept = await rowsOf(physical);
    expect(kept).toHaveLength(LINES);
    expect(new Set(kept).size).toBe(LINES);
  });

  it("by key, starts over, and each line finds the row it wrote", async () => {
    const { job, physical } = await importOf("Keyed", titles(), true);
    const after = await stopAfterTwo(job);
    expect(after.checkpoint).toEqual({ resumable: true });
    expect(jobCanRetry({ ...after, status: "failed" })).toBe(true);

    const outcome = await runners.import({
      job: after,
      making: unnoted,
      progress: async () => undefined,
    });
    expect(outcome.result).toMatchObject({ inserted: 200, updated: 1_000 });
    const kept = await rowsOf(physical);
    expect(kept).toHaveLength(LINES);
    expect(new Set(kept).size).toBe(LINES);
  });

  it("by key, is not tried again once a line with no key added a row", async () => {
    const { job } = await importOf("Unkeyed", titles(7), true);
    const after = await stopAfterTwo(job);
    expect(after.checkpoint).toEqual({ resumable: false });
    expect(jobCanRetry({ ...after, status: "failed" })).toBe(false);
  });
});
