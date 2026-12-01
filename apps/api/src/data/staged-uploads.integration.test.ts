/**
 * How long a file waiting for its job is kept, against a real database: to
 * its deadline, and past it for as long as a job may still read it, and no
 * longer.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobKind, JobStatus } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DiskStore } from "../files/index.js";
import { createTestDatabase } from "../test-database.js";
import {
  copyStagedUpload,
  purgeStagedUploads,
  stageUploadFile,
} from "./staged-uploads.js";

const suffix = randomBytes(6).toString("hex");
const HOUR = 3_600;

describe("a file waiting for its job", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let files: DiskStore;
  let folder = "";
  let owner = "";
  let other = "";

  beforeAll(async () => {
    const created = await createTestDatabase("staged_uploads");
    db = created.db;
    close = created.close;
    folder = await mkdtemp(join(tmpdir(), "staged-uploads-"));
    files = new DiskStore(join(folder, "store"));
    await writeFile(join(folder, "file.csv"), "Title\nA\n");
    [owner, other] = (
      await db
        .insertInto("users")
        .values(
          ["owner", "other"].map((name) => ({
            email: `${name}-${suffix}@example.org`,
            displayName: name,
          })),
        )
        .returning("id")
        .execute()
    ).map((row) => row.id) as [string, string];
  });

  afterAll(async () => {
    await close?.();
  });

  /** A file whose deadline is `seconds` away, and the job that names it. */
  async function waiting(
    seconds: number,
    job?: {
      kind: JobKind;
      status: JobStatus;
      checkpoint?: Record<string, unknown>;
    },
  ) {
    const kind =
      job?.kind === "import_snapshot"
        ? ("snapshot" as const)
        : job?.kind === "import_workbook"
          ? ("workbook" as const)
          : ("import" as const);
    const id = await stageUploadFile(db, files, {
      userId: owner,
      kind,
      filename: "file.csv",
      path: join(folder, "file.csv"),
      size: 8,
      contentType: "text/csv",
      ttlSeconds: seconds,
    });
    if (job) {
      await db
        .insertInto("jobs")
        .values({
          ...job,
          checkpoint: job.checkpoint ?? null,
          userId: owner,
          input: kind === "snapshot" ? { snapshotId: id } : { importId: id },
        })
        .execute();
    }
    const copy = async (userId = owner) =>
      (await copyStagedUpload(db, files, {
        id,
        userId,
        kind,
        maxBytes: 100,
        path: join(folder, randomBytes(6).toString("hex")),
      })) !== undefined;
    return { id, copy };
  }
  const purge = () =>
    purgeStagedUploads(db, files, (error) => {
      throw error;
    });

  it.each([
    ["a waiting import", "import", "queued", undefined],
    ["a running import", "import", "running", undefined],
    ["a waiting workbook", "import_workbook", "queued", undefined],
    ["a running base", "import_snapshot", "running", undefined],
    [
      "an import that may be taken up again",
      "import",
      "failed",
      { resumable: true },
    ],
  ] as const)("is kept past its deadline for %s", async (...given) => {
    const [, kind, status, checkpoint] = given;
    const file = await waiting(-HOUR, {
      kind,
      status,
      ...(checkpoint ? { checkpoint } : {}),
    });
    expect(await purge()).toBe(0);
    expect(await file.copy()).toBe(true);
    // Its owner's still, and nobody else's.
    expect(await file.copy(other)).toBe(false);
  });

  it.each([
    ["none", undefined],
    ["a finished one", { kind: "import", status: "done" }],
    [
      "a cancelled one, whatever it noted",
      {
        kind: "import",
        status: "cancelled",
        checkpoint: { resumable: true },
      },
    ],
    [
      "one that may not be taken up again",
      { kind: "import", status: "failed", checkpoint: { resumable: false } },
    ],
    ["one that noted nothing", { kind: "import", status: "failed" }],
    ["a failed base", { kind: "import_snapshot", status: "failed" }],
  ] as const)("goes at its deadline when its job is %s", async (_, job) => {
    const file = await waiting(-HOUR, job);
    expect(await file.copy()).toBe(false);
    expect(await purge()).toBe(1);
  });

  it("is kept to its deadline with no job, and goes with the job it waited for", async () => {
    const early = await waiting(HOUR);
    expect(await purge()).toBe(0);
    expect(await early.copy()).toBe(true);

    const late = await waiting(-HOUR, {
      kind: "import",
      status: "failed",
      checkpoint: { resumable: true },
    });
    expect(await purge()).toBe(0);
    await db.deleteFrom("jobs").execute();
    expect(await late.copy()).toBe(false);
    // With those kept above for jobs that are gone now too.
    expect(await purge()).toBeGreaterThanOrEqual(1);
    expect(await early.copy()).toBe(true);
  });
});
