/**
 * Ways a new base is made, through the real router on a migrated database,
 * their jobs run as the worker runs them: a template, a workbook, a
 * snapshot, an Airtable base read through a stand-in for its API, and the
 * client databases that may hold a base.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_TEMPLATES } from "@anygriddb/core";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptSecret } from "../auth/crypto.js";
import { keyRing } from "../auth/key-ring.js";
import { withAudit } from "../data/audit-context.js";
import { stageSnapshotFile } from "../data/snapshot-stage.js";
import { snapshotOf } from "../data/snapshot.test-helpers.js";
import { stageWorkbook } from "../data/workbook-import.js";
import type { Env } from "../env.js";
import { DiskStore } from "../files/index.js";
import { scanWorkbook } from "../import-file.js";
import { jobRunners } from "../job-runners.js";
import { claimJob, runJob } from "../jobs.js";
import { recordingBus } from "../realtime/recording-bus.test-helpers.js";
import { readSettings, writeSettings } from "../settings.js";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  browserFactory,
  enrollTotp,
  errorCode,
  signedInBrowser,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const AIRTABLE_BASE = "app" + "A".repeat(14);
const AIRTABLE_TOKEN = `pat${"made.up-token".repeat(3)}`;

/** A stand-in for Airtable's Web API: one table, two records, one page. */
const airtable = ((url: string) => {
  const path = new URL(url).pathname;
  if (path.endsWith("/tables")) {
    return Promise.resolve(
      Response.json({
        tables: [
          {
            id: "tblClients",
            name: "Clients",
            primaryFieldId: "fld1",
            fields: [{ id: "fld1", name: "Name", type: "singleLineText" }],
            views: [{ id: "viw1", name: "Grid view", type: "grid" }],
          },
        ],
      }),
    );
  }
  return Promise.resolve(
    Response.json({
      records: [
        { id: "rec1", fields: { fld1: "Acme" } },
        { id: "rec2", fields: { fld1: "Globex" } },
      ],
    }),
  );
}) as typeof fetch;

describe("a new base made", () => {
  let world: BaseWorld;
  let files: DiskStore;
  let owner: TestBrowser;
  let maker: TestBrowser;
  let makerId = "";
  let workbook = "";
  const suffix = randomBytes(6).toString("hex");
  const env = {
    AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
    PUBLIC_URL: "https://grid.example.org",
  } as unknown as Env;

  /** Runs a queued job to its end, as the worker does. */
  async function run(jobId: string) {
    const job = await claimJob(world.db, jobId);
    if (!job) throw new Error("the job is not queued");
    const deps = {
      db: world.db,
      bus: recordingBus().bus,
      files,
      log: () => undefined,
      key: env.AUTH_ENCRYPTION_KEY,
      airtableFetch: airtable,
    };
    return runJob(
      deps,
      job,
      jobRunners(deps)[job.kind],
      new AbortController().signal,
    );
  }

  /** The base a finished job made, as its author's catalog lists it. */
  async function madeBy(jobId: string, who: TestBrowser = owner) {
    const finished = await run(jobId);
    expect(finished?.status).toBe("done");
    const baseId = (finished?.result as { baseId: string }).baseId;
    const base = (await who.call().catalog.list()).find(
      (item) => item.id === baseId,
    );
    if (!base) throw new Error("the base is not listed");
    return base;
  }

  /** The names in a table's first text field, sorted. */
  async function names(tableId: string, field: string) {
    const { rows } = await owner.call().rows.read({ tableId, limit: 10 });
    return rows.map((row) => row[field]).sort();
  }

  /** A workbook staged by `userId`, as its upload leaves it. */
  async function staged(userId: string) {
    const { importId } = await stageWorkbook(world.db, files, {
      userId,
      filename: "Ventes 2026.xlsx",
      path: workbook,
      size: (await stat(workbook)).size,
      sheets: await scanWorkbook(workbook, 1_000_000, "Field"),
    });
    return importId;
  }

  /** Runs `body` while only administrators may make a base. */
  async function adminsOnly(body: () => Promise<void>) {
    const before = (await readSettings(world.db)).baseCreation;
    await writeSettings(world.db, world.ownerId, { baseCreation: "admins" });
    try {
      await body();
    } finally {
      await writeSettings(world.db, world.ownerId, { baseCreation: before });
    }
  }

  beforeAll(async () => {
    world = await baseWorld("catalog_imports", "Ledger");
    const folder = await mkdtemp(join(tmpdir(), "anygriddb-imports-"));
    files = new DiskStore(join(folder, "files"));
    const browsers = browserFactory({
      db: () => world.db,
      env,
      hub: { closeUser: () => 0, closeAllBut: () => 0, closeSession: () => 0 },
    });
    owner = await signedInBrowser(browsers, world.db, world.ownerId);
    // Someone who may make a base, and is no administrator.
    maker = browsers();
    makerId = await signUpProved(maker, world.db, {
      email: `maker-${suffix}@example.org`,
      displayName: "Max Maker",
      password: PASSWORD,
    });
    await enrollTotp(maker);
    const book = new ExcelJS.Workbook();
    const clients = book.addWorksheet("Clients");
    clients.addRow(["Name", "Amount"]);
    clients.addRow(["Acme", 10]);
    clients.addRow(["Globex", 20]);
    clients.addRow(["Initech", 30]);
    const notes = book.addWorksheet("Notes");
    notes.addRow(["Text"]);
    notes.addRow(["First"]);
    workbook = join(folder, "Ventes 2026.xlsx");
    await writeFile(workbook, Buffer.from(await book.xlsx.writeBuffer()));
    const { id: tableId } = await owner.call().catalog.createTable({
      baseId: world.baseId,
      name: "Entries",
      columns: [{ name: "label", label: "Label", fieldType: "text" }],
    });
    await owner.call().rows.insertMany({
      tableId,
      rows: [{ label: "Rent" }, { label: "Power" }],
    });
  }, 120_000);

  afterAll(async () => {
    await world.close();
  });

  describe("from a template", () => {
    it("offers every template with the tables it makes, as a base made from it has them", async () => {
      const offered = await maker.call().catalog.templates();
      expect(offered.map((template) => template.id)).toEqual(
        BASE_TEMPLATES.map((template) => template.id),
      );
      const [first] = offered;
      if (!first) throw new Error("no template");
      const { id } = await maker
        .call()
        .catalog.createBase({ name: "From a template", template: first.id });
      const base = (await maker.call().catalog.list()).find(
        (item) => item.id === id,
      );
      expect(base?.tables.map((table) => table.name)).toEqual(first.tables);
    });

    it("offers nothing to someone signed out", async () => {
      const signedOut = browserFactory({
        db: () => world.db,
        env,
        hub: {
          closeUser: () => 0,
          closeAllBut: () => 0,
          closeSession: () => 0,
        },
      })();
      expect(await errorCode(signedOut.call().catalog.templates())).toBe(
        "UNAUTHORIZED",
      );
    });
  });

  describe("in a client's database", () => {
    it("offers an administrator the sources that can hold a base, and nobody else any", async () => {
      const [warehouse] = await withAudit(
        world.db,
        { userId: world.ownerId },
        (tx) =>
          tx
            .insertInto("sources")
            .values(
              (["postgres", "mongodb"] as const).map((engine) => ({
                name: engine === "postgres" ? "Warehouse" : "Logs",
                engine,
                host: "198.51.100.20",
                port: engine === "postgres" ? 5432 : 27017,
                database: "ledger",
                username: "reader",
                passwordCiphertext: Buffer.from("sealed"),
                passwordNonce: Buffer.from("nonce"),
              })),
            )
            .returning("id")
            .execute(),
      );
      expect(await owner.call().catalog.sourceHomes()).toEqual([
        { id: warehouse?.id, name: "Warehouse", engine: "postgres" },
      ]);
      expect(await maker.call().catalog.sourceHomes()).toEqual([]);
    });
  });

  describe("from a workbook", () => {
    it("makes a base of the chosen sheets, named after the file, for who uploaded it", async () => {
      const importId = await staged(world.ownerId);
      const { jobId } = await owner
        .call()
        .catalog.importWorkbook({ importId, sheets: [0] });
      const base = await madeBy(jobId);
      expect(base).toMatchObject({ name: "Ventes 2026", role: "owner" });
      expect(base.tables.map((table) => table.name)).toEqual(["Clients"]);
      const clients = base.tables[0];
      const field = clients?.columns.find((column) => column.label === "Name");
      expect(await names(clients?.id ?? "", field?.name ?? "")).toEqual([
        "Acme",
        "Globex",
        "Initech",
      ]);
    });

    it("refuses a sheet the workbook does not have, and a workbook someone else uploaded", async () => {
      const importId = await staged(world.ownerId);
      expect(
        await errorCode(
          owner.call().catalog.importWorkbook({ importId, sheets: [0, 5] }),
        ),
      ).toBe("invalid_mapping");
      expect(
        await errorCode(
          maker.call().catalog.importWorkbook({ importId, sheets: [0] }),
        ),
      ).toBe("unknown_import");
    });

    it("is refused to someone with no second factor, and to who may not make a base", async () => {
      const ownImport = await staged(world.viewerId);
      expect(
        await errorCode(
          world.viewer
            .call()
            .catalog.importWorkbook({ importId: ownImport, sheets: [0] }),
        ),
      ).toBe("mfa_enrollment_required");
      const makers = await staged(makerId);
      await adminsOnly(async () => {
        expect(
          await errorCode(
            maker
              .call()
              .catalog.importWorkbook({ importId: makers, sheets: [0] }),
          ),
        ).toBe("base_creation_restricted");
      });
    });
  });

  describe("from a snapshot", () => {
    async function stagedSnapshot(userId: string) {
      const written = await snapshotOf(world.db, files, world.baseId, {
        withData: true,
      });
      try {
        let path: string;
        let size: number;
        if (written.packed.kind === "zip") {
          ({ path, size } = written.packed);
        } else {
          path = join(written.folder.path, "upload.json");
          await writeFile(path, written.packed.bytes);
          size = written.packed.bytes.length;
        }
        return (
          await stageSnapshotFile(world.db, files, {
            userId,
            path,
            size,
            filename: written.packed.filename,
          })
        ).snapshotId;
      } finally {
        await written.close();
      }
    }

    it("makes a base of the uploaded snapshot, with its rows, under the name given", async () => {
      const snapshotId = await stagedSnapshot(world.ownerId);
      const { jobId } = await owner
        .call()
        .catalog.importSnapshot({ snapshotId, name: "Ledger, imported" });
      const base = await madeBy(jobId);
      expect(base).toMatchObject({ name: "Ledger, imported", role: "owner" });
      const entries = base.tables.find((table) => table.name === "Entries");
      expect(await names(entries?.id ?? "", "label")).toEqual([
        "Power",
        "Rent",
      ]);
    });

    it("makes nothing of a snapshot someone else uploaded", async () => {
      const snapshotId = await stagedSnapshot(world.ownerId);
      const bases = (await maker.call().catalog.list()).length;
      const { jobId } = await maker
        .call()
        .catalog.importSnapshot({ snapshotId });
      const finished = await run(jobId);
      expect(finished?.status).toBe("failed");
      expect(finished?.errorCode).toBe("unknown_snapshot");
      expect(await maker.call().catalog.list()).toHaveLength(bases);
    });

    it("is refused to someone with no second factor, and to who may not make a base", async () => {
      const snapshotId = await stagedSnapshot(world.viewerId);
      expect(
        await errorCode(
          world.viewer.call().catalog.importSnapshot({ snapshotId }),
        ),
      ).toBe("mfa_enrollment_required");
      await adminsOnly(async () => {
        expect(
          await errorCode(maker.call().catalog.importSnapshot({ snapshotId })),
        ).toBe("base_creation_restricted");
      });
    });
  });

  describe("from an Airtable base", () => {
    it("reads the base's id from its address, keeps the token sealed, and makes the base", async () => {
      const { jobId } = await owner.call().catalog.importAirtable({
        base: `https://grid.example.org/${AIRTABLE_BASE}/tblClients/viw1`,
        token: AIRTABLE_TOKEN,
        name: "Clients, imported",
      });
      const queued = await world.db
        .selectFrom("jobs")
        .select(["kind", "userId", "input"])
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow();
      expect(queued).toMatchObject({
        kind: "import_airtable",
        userId: world.ownerId,
        input: { airtableBaseId: AIRTABLE_BASE, name: "Clients, imported" },
      });
      expect(JSON.stringify(queued.input)).not.toContain(AIRTABLE_TOKEN);
      const sealed = (
        queued.input as { token: { ciphertext: string; nonce: string } }
      ).token;
      expect(
        decryptSecret(
          Buffer.from(sealed.ciphertext, "base64"),
          Buffer.from(sealed.nonce, "base64"),
          env.AUTH_ENCRYPTION_KEY,
          "job-token",
        ),
      ).toBe(AIRTABLE_TOKEN);

      const base = await madeBy(jobId);
      expect(base).toMatchObject({ name: "Clients, imported", role: "owner" });
      const clients = base.tables[0];
      const field = clients?.columns.find((column) => column.label === "Name");
      expect(await names(clients?.id ?? "", field?.name ?? "")).toEqual([
        "Acme",
        "Globex",
      ]);
      const { input } = await world.db
        .selectFrom("jobs")
        .select("input")
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow();
      expect(input).not.toHaveProperty("token");
    });

    it("refuses an address that names no base, and a token of another form", async () => {
      expect(
        await errorCode(
          owner.call().catalog.importAirtable({
            base: "https://grid.example.org/no-base-here",
            token: AIRTABLE_TOKEN,
          }),
        ),
      ).toBe("BAD_REQUEST");
      expect(
        await errorCode(
          owner.call().catalog.importAirtable({
            base: AIRTABLE_BASE,
            token: "not-a-token",
          }),
        ),
      ).toBe("BAD_REQUEST");
    });

    it("is refused to someone with no second factor, and to who may not make a base", async () => {
      const input = { base: AIRTABLE_BASE, token: AIRTABLE_TOKEN };
      expect(
        await errorCode(world.viewer.call().catalog.importAirtable(input)),
      ).toBe("mfa_enrollment_required");
      await adminsOnly(async () => {
        expect(
          await errorCode(maker.call().catalog.importAirtable(input)),
        ).toBe("base_creation_restricted");
      });
      const queued = await world.db
        .selectFrom("jobs")
        .select("id")
        .where("kind", "=", "import_airtable")
        .where("userId", "in", [world.viewerId, makerId])
        .execute();
      expect(queued).toEqual([]);
    });
  });
});
