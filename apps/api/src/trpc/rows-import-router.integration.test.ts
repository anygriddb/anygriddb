/**
 * A file staged by an import's preview, then committed through the real
 * router on a migrated database: the job it queues writes the file's rows,
 * into a table that exists or one made from the file for whoever manages
 * the base. Someone else's file, a column past the file's, and what the
 * caller's role does not give are refused, and queue nothing.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import { stageImport } from "../data/import-commit.js";
import type { Env } from "../env.js";
import { DiskStore } from "../files/index.js";
import { jobRunners } from "../job-runners.js";
import { claimJob, runJob } from "../jobs.js";
import { recordingBus } from "../realtime/recording-bus.test-helpers.js";
import { createTestDatabase } from "../test-database.js";
import {
  browserFactory,
  enrollTotp,
  errorCode,
  joinBase,
  signUpProved,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const PASSWORD = "correct horse battery staple";
const LINES = ["Title,Pages", "Dune,412", "Emma,474"];

describe("an import committed", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let files: DiskStore;
  let folder = "";
  const env = {
    AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
    PUBLIC_URL: "https://grid.example.org",
  } as unknown as Env;
  const hub = {
    closeUser: () => 0,
    closeAllBut: () => 0,
    closeSession: () => 0,
  };
  const browser = browserFactory({ db: () => db, env, hub });
  const owner = browser();
  const editor = browser();
  const viewer = browser();
  const ids: Record<string, string> = {};
  let baseId = "";
  let tableId = "";
  let serial = 0;

  const account = (who: string) => ({
    email: `${who}-${suffix}@example.org`,
    displayName: who,
    password: PASSWORD,
  });

  /** What the preview leaves: the file kept for its uploader, and its shape. */
  async function staged(who: string): Promise<string> {
    serial += 1;
    const path = join(folder, `books-${String(serial)}.csv`);
    const text = `${LINES.join("\n")}\n`;
    await writeFile(path, text);
    return stageImport(db, files, {
      userId: ids[who] ?? "",
      filename: "books.csv",
      path,
      size: Buffer.byteLength(text),
      shape: {
        format: "csv",
        headers: ["Title", "Pages"],
        delimiter: ",",
        headerLine: 1,
        total: LINES.length - 1,
      },
    });
  }

  /** The queue's worker, taking the job up and running it to its end. */
  async function work(jobId: string) {
    const { bus } = recordingBus();
    const log = () => undefined;
    const job = await claimJob(db, jobId);
    if (!job) throw new Error("the job was not queued");
    return runJob(
      { db, bus, files, log },
      job,
      jobRunners({ db, bus, files, log }).import,
      new AbortController().signal,
    );
  }

  const importsOf = async (who: string) =>
    (
      await db
        .selectFrom("jobs")
        .select("id")
        .where("kind", "=", "import")
        .where("userId", "=", ids[who] ?? "")
        .execute()
    ).length;

  const titles = async (inTable: string) =>
    (await owner.call().rows.read({ tableId: inTable, limit: 100 })).rows.map(
      (row) => [row.title, row.pages],
    );

  beforeAll(async () => {
    const created = await createTestDatabase("rows_import_router");
    db = created.db;
    close = created.close;
    folder = await mkdtemp(join(tmpdir(), "import-commit-"));
    files = new DiskStore(await mkdtemp(join(tmpdir(), "import-store-")));
    await owner.signUpFirst(account("owner"));
    await enrollTotp(owner);
    ids.owner = (
      await db
        .selectFrom("users")
        .select("id")
        .where("email", "=", account("owner").email)
        .executeTakeFirstOrThrow()
    ).id;
    baseId = (await owner.call().catalog.createBase({ name: "Library" })).id;
    tableId = (
      await owner.call().catalog.createTable({
        baseId,
        name: "Books",
        columns: [
          { name: "title", label: "Title", fieldType: "text" },
          { name: "pages", label: "Pages", fieldType: "number" },
        ],
      })
    ).id;
    for (const [page, who, role] of [
      [editor, "editor", "editor"],
      [viewer, "viewer", "viewer"],
    ] as const) {
      ids[who] = await signUpProved(page, db, account(who));
      await joinBase(db, { baseId, userId: ids[who] ?? "", role });
    }
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("queues an import into a table that exists, whose job writes the file's rows", async () => {
    const committed = await editor.call().rows.importCommit({
      importId: await staged("editor"),
      target: { kind: "existing", tableId },
      mapping: [
        { source: 0, column: "title" },
        { source: 1, column: "pages" },
      ],
    });
    expect(committed.tableId).toBe(tableId);
    expect(
      await editor.call().jobs.get({ jobId: committed.jobId }),
    ).toMatchObject({ kind: "import", status: "queued" });
    expect(await titles(tableId)).toEqual([]);

    await work(committed.jobId);
    expect(
      await editor.call().jobs.get({ jobId: committed.jobId }),
    ).toMatchObject({ status: "done" });
    expect(await titles(tableId)).toEqual([
      ["Dune", "412"],
      ["Emma", "474"],
    ]);
  });

  it("makes a new table from the file for who manages the base", async () => {
    const committed = await owner.call().rows.importCommit({
      importId: await staged("owner"),
      target: { kind: "new", baseId, name: "Shelf" },
      mapping: [
        { source: 0, create: { label: "Name", fieldType: "text" } },
        { source: 1, create: { label: "Length", fieldType: "number" } },
      ],
    });
    expect(committed.tableId).not.toBe(tableId);
    const { views } = await owner
      .call()
      .catalog.views({ tableId: committed.tableId });
    expect(views.length).toBeGreaterThan(0);
    await work(committed.jobId);
    const read = await owner
      .call()
      .rows.read({ tableId: committed.tableId, limit: 100 });
    const made = await db
      .selectFrom("dataColumns")
      .select(["name", "label"])
      .where("tableId", "=", committed.tableId)
      .where("label", "in", ["Name", "Length"])
      .orderBy("position")
      .execute();
    expect(made.map((column) => column.label)).toEqual(["Name", "Length"]);
    expect(
      read.rows.map((row) => made.map((column) => row[column.name])),
    ).toEqual([
      ["Dune", "412"],
      ["Emma", "474"],
    ]);
  });

  it("commits no file staged by someone else, nor a column past the file's", async () => {
    const before = await importsOf("editor");
    expect(
      await errorCode(
        editor.call().rows.importCommit({
          importId: await staged("owner"),
          target: { kind: "existing", tableId },
          mapping: [{ source: 0, column: "title" }],
        }),
      ),
    ).toBe("unknown_import");
    expect(
      await errorCode(
        editor.call().rows.importCommit({
          importId: await staged("editor"),
          target: { kind: "existing", tableId },
          mapping: [{ source: 2, column: "title" }],
        }),
      ),
    ).toBe("invalid_mapping");
    expect(await importsOf("editor")).toBe(before);
  });

  it("commits nothing a role does not give: rows to a viewer, a new table or new fields to an editor", async () => {
    const tables = async () =>
      (
        await db
          .selectFrom("dataTables")
          .select("id")
          .where("baseId", "=", baseId)
          .execute()
      ).length;
    const tablesBefore = await tables();
    const before = {
      editor: await importsOf("editor"),
      viewer: await importsOf("viewer"),
    };
    expect(
      await errorCode(
        viewer.call().rows.importCommit({
          importId: await staged("viewer"),
          target: { kind: "existing", tableId },
          mapping: [{ source: 0, column: "title" }],
        }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        editor.call().rows.importCommit({
          importId: await staged("editor"),
          target: { kind: "new", baseId, name: "Not theirs" },
          mapping: [
            { source: 0, create: { label: "Name", fieldType: "text" } },
          ],
        }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        editor.call().rows.importCommit({
          importId: await staged("editor"),
          target: { kind: "existing", tableId },
          mapping: [
            { source: 0, column: "title" },
            { source: 1, create: { label: "Length", fieldType: "number" } },
          ],
        }),
      ),
    ).toBe("access_denied");
    expect(await importsOf("editor")).toBe(before.editor);
    expect(await importsOf("viewer")).toBe(before.viewer);
    expect(await tables()).toBe(tablesBefore);
  });
});
