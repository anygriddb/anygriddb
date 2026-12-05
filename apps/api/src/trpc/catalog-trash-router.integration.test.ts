/**
 * The trash through the real router on a migrated database, its purge run
 * as the worker runs it: what a base's trash shows each member, the bases
 * in the trash their managers may bring back, and items deleted for good.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeSchemaName } from "@anygriddb/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DiskStore } from "../files/index.js";
import { jobRunners } from "../job-runners.js";
import { claimJob, runJob } from "../jobs.js";
import { recordingBus } from "../realtime/recording-bus.test-helpers.js";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  plainBrowsers,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";

describe("the trash", () => {
  let world: BaseWorld;
  let files: DiskStore;
  let editor: TestBrowser;
  let manager: TestBrowser;
  let stranger: TestBrowser;
  let editorId = "";
  let made = 0;
  const suffix = randomBytes(6).toString("hex");

  /** Runs a queued job to its end, as the worker does. */
  async function run(jobId: string) {
    const job = await claimJob(world.db, jobId);
    if (!job) throw new Error("the job is not queued");
    const deps = {
      db: world.db,
      bus: recordingBus().bus,
      files,
      log: () => undefined,
    };
    return runJob(
      deps,
      job,
      jobRunners(deps)[job.kind],
      new AbortController().signal,
    );
  }

  /** A table of the base, with a second field and a shared view. */
  async function table() {
    made += 1;
    const { id } = await world.owner.call().catalog.createTable({
      baseId: world.baseId,
      name: `Records ${String(made)}`,
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "extra", label: "Extra", fieldType: "text" },
      ],
    });
    const view = await world.owner
      .call()
      .catalog.createView({ tableId: id, name: "Old", viewType: "grid" });
    return { id, viewId: view.id };
  }

  const listed = async (who: TestBrowser) =>
    who.call().catalog.trash({ baseId: world.baseId });

  beforeAll(async () => {
    world = await baseWorld("catalog_trash", "Archive");
    files = new DiskStore(await mkdtemp(join(tmpdir(), "anygriddb-files-")));
    const browsers = plainBrowsers(() => world.db);
    const person = async (name: string, displayName: string) => {
      const browser = browsers();
      const id = await signUpProved(browser, world.db, {
        email: `${name}-${suffix}@example.org`,
        displayName,
        password: PASSWORD,
      });
      return { browser, id };
    };
    ({ browser: editor, id: editorId } = await person("editor", "Eddie"));
    await joinBase(world.db, {
      baseId: world.baseId,
      userId: editorId,
      role: "editor",
    });
    // An owner of the base who is no administrator.
    const mona = await person("manager", "Mona Manager");
    manager = mona.browser;
    await enrollTotp(manager);
    await joinBase(world.db, {
      baseId: world.baseId,
      userId: mona.id,
      role: "owner",
    });
    ({ browser: stranger } = await person("stranger", "Sam Stranger"));
  }, 120_000);

  afterAll(async () => {
    await world.close();
  });

  describe("a base's trash", () => {
    it("shows each member what they may restore, and whether they may purge it", async () => {
      const kept = await table();
      const gone = await table();
      await world.owner
        .call()
        .catalog.deleteColumn({ tableId: kept.id, name: "extra" });
      await world.owner.call().catalog.deleteView({ viewId: kept.viewId });
      await world.owner.call().catalog.deleteTable({ tableId: gone.id });

      const ownerSees = await listed(world.owner);
      expect(ownerSees.canPurge).toBe(true);
      expect(
        ownerSees.items.map((item) => [item.kind, item.name]).sort(),
      ).toEqual(
        [
          ["column", "Extra"],
          ["table", `Records ${String(made)}`],
          ["view", "Old"],
        ].sort(),
      );
      for (const item of ownerSees.items) {
        expect(item.deletedBy).toBe("Olive Owner");
        expect(Date.parse(item.purgeAt)).toBeGreaterThan(
          Date.parse(item.deletedAt),
        );
      }
      // An editor arranges views, not fields or tables.
      const editorSees = await listed(editor);
      expect(editorSees.canPurge).toBe(false);
      expect(editorSees.items.map((item) => item.kind)).toEqual(["view"]);
      expect(await listed(world.viewer)).toEqual({
        items: [],
        canPurge: false,
      });
      const { jobId } = await world.owner
        .call()
        .catalog.purgeTrash({ baseId: world.baseId });
      if (jobId) await run(jobId);
    });

    it("is not shown to someone the base does not reach", async () => {
      expect(await errorCode(listed(stranger))).toBe("access_denied");
    });
  });

  describe("bases in the trash", () => {
    it("are listed to who managed them, and to no one else of theirs", async () => {
      const { id } = await world.owner
        .call()
        .catalog.createBase({ name: "Spare" });
      await joinBase(world.db, {
        baseId: id,
        userId: editorId,
        role: "editor",
      });
      await world.owner.call().catalog.deleteBase({ baseId: id });
      const { items } = await world.owner.call().catalog.trashedBases();
      expect(items).toEqual([
        expect.objectContaining({
          kind: "base",
          id,
          name: "Spare",
          deletedBy: "Olive Owner",
          homeSchema: null,
        }),
      ]);
      expect((await editor.call().catalog.trashedBases()).items).toEqual([]);
      await world.owner.call().catalog.restore({ kind: "base", id });
      expect((await world.owner.call().catalog.trashedBases()).items).toEqual(
        [],
      );
    });

    it("are told to no one signed out", async () => {
      const signedOut = plainBrowsers(() => world.db)();
      expect(await errorCode(signedOut.call().catalog.trashedBases())).toBe(
        "UNAUTHORIZED",
      );
    });
  });

  describe("a purge", () => {
    it("deletes the chosen items for good, in the background, and leaves the rest", async () => {
      const first = await table();
      const second = await table();
      await world.owner.call().catalog.deleteTable({ tableId: first.id });
      await world.owner.call().catalog.deleteTable({ tableId: second.id });
      const { jobId } = await world.owner.call().catalog.purgeTrash({
        baseId: world.baseId,
        items: [{ kind: "table", id: first.id }],
      });
      if (!jobId) throw new Error("no job");
      const finished = await run(jobId);
      expect(finished?.status).toBe("done");
      expect(finished?.result).toEqual({ purged: 1 });
      const left = await world.db
        .selectFrom("dataTables")
        .select("id")
        .where("id", "in", [first.id, second.id])
        .execute();
      expect(left.map((row) => row.id)).toEqual([second.id]);
      expect((await listed(world.owner)).items.map((item) => item.id)).toEqual([
        second.id,
      ]);
    });

    it("empties the whole trash when no item is named, and has nothing to do once it is empty", async () => {
      const { id, viewId } = await table();
      await world.owner
        .call()
        .catalog.deleteColumn({ tableId: id, name: "extra" });
      await world.owner.call().catalog.deleteView({ viewId });
      const { jobId } = await world.owner
        .call()
        .catalog.purgeTrash({ baseId: world.baseId });
      if (!jobId) throw new Error("no job");
      expect((await run(jobId))?.status).toBe("done");
      expect((await listed(world.owner)).items).toEqual([]);
      expect(
        await world.owner.call().catalog.purgeTrash({ baseId: world.baseId }),
      ).toEqual({ jobId: null });
    });

    it("is refused to a member who does not manage the base", async () => {
      const { id } = await table();
      await world.owner.call().catalog.deleteTable({ tableId: id });
      for (const who of [world.viewer, editor, stranger]) {
        expect(
          await errorCode(
            who.call().catalog.purgeTrash({ baseId: world.baseId }),
          ),
        ).toBe("access_denied");
      }
      expect((await listed(world.owner)).items.map((item) => item.id)).toEqual([
        id,
      ]);
    });

    it("refuses an item of another base", async () => {
      const { id: other } = await world.owner
        .call()
        .catalog.createBase({ name: "Other" });
      const { id: elsewhere } = await world.owner.call().catalog.createTable({
        baseId: other,
        name: "Elsewhere",
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      });
      await world.owner.call().catalog.deleteTable({ tableId: elsewhere });
      expect(
        await errorCode(
          world.owner.call().catalog.purgeTrash({
            baseId: world.baseId,
            items: [{ kind: "table", id: elsewhere }],
          }),
        ),
      ).toBe("invalid_restore");
    });

    it("drops a schema in a source only for an administrator, and only the base's own", async () => {
      const item = { kind: "base" as const, id: world.baseId };
      const dropSchema = homeSchemaName(world.baseId);
      expect(
        await errorCode(
          manager.call().catalog.purgeTrash({
            baseId: world.baseId,
            items: [item],
            dropSchema,
          }),
        ),
      ).toBe("access_denied");
      // A base kept in AnyGridDB's own database owns no schema elsewhere.
      expect(
        await errorCode(
          world.owner.call().catalog.purgeTrash({
            baseId: world.baseId,
            items: [item],
            dropSchema,
          }),
        ),
      ).toBe("invalid_arguments");
      expect(
        (await world.owner.call().catalog.list()).map((base) => base.id),
      ).toContain(world.baseId);
    });
  });
});
