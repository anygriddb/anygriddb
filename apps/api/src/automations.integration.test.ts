/**
 * Automations as the queue runs them, against a real database: branches,
 * loops, deleting a row, a deleted row's trigger, an incoming webhook, and
 * conditions held to their values.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AutomationAction,
  AutomationTrigger,
  FilterGroup,
} from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import type { TaskList } from "graphile-worker";
import { runJobs } from "./queue/run-once.test-helpers.js";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBindings } from "./auth/access.js";
import {
  assertAutomation,
  queueWebhookRun,
  renewAutomationWebhook,
  saveAutomation,
  setAutomationEnabled,
} from "./automations.js";
import { createMadeRole } from "./data/made-roles.js";
import { setMemberRole } from "./data/members.js";
import { readPage } from "./data/rows.js";
import { narrowOn } from "./data/rules.test-helpers.js";
import { insertBase, insertTable } from "./data/schema-ops.js";
import { readEnv } from "./env.js";
import { DiskStore } from "./files/index.js";
import { taskGroups } from "./queue/tasks.js";
import { recordingBus } from "./realtime/recording-bus.test-helpers.js";
import {
  createRows,
  deleteRows,
  findLiveTable,
  loadRowScope,
  updateRows,
} from "./services/rows.js";
import { applicationPool, createTestDatabase } from "./test-database.js";

const suffix = randomBytes(6).toString("hex");
const key = randomBytes(32);
const { bus } = recordingBus();
const meta = { source: "web" };

describe("automations run by the queue", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let pool: pg.Pool;
  let tasks: TaskList;
  let owner = "";
  let tasksId = "";
  let logId = "";

  beforeAll(async () => {
    const created = await createTestDatabase("automations");
    db = created.db;
    close = created.close;
    pool = applicationPool(created.url, 4);
    const person = await db
      .insertInto("users")
      .values({ email: `owner-${suffix}@example.com`, displayName: "Owner" })
      .returning("id")
      .executeTakeFirstOrThrow();
    owner = person.id;
    const baseId = (await insertBase(db, owner, { name: "Flows" })).id;
    tasksId = (
      await insertTable(db, owner, {
        baseId,
        name: "Tasks",
        columns: [
          { name: "name", label: "Name", fieldType: "text" },
          { name: "status", label: "Status", fieldType: "text" },
          { name: "note", label: "Note", fieldType: "text" },
          { name: "points", label: "Points", fieldType: "number" },
        ],
      })
    ).id;
    logId = (
      await insertTable(db, owner, {
        baseId,
        name: "Log",
        columns: [{ name: "note", label: "Note", fieldType: "text" }],
      })
    ).id;
    const env = readEnv({
      DATABASE_URL: created.url,
      AUTH_ENCRYPTION_KEY: key.toString("base64"),
    });
    const groups = taskGroups({
      db,
      bus,
      env,
      files: new DiskStore(await mkdtemp(join(tmpdir(), "anygriddb-files-"))),
      log: () => undefined,
    });
    tasks = Object.assign(
      {},
      ...groups.map((group) => group.tasks),
    ) as TaskList;
  });

  afterAll(async () => {
    await pool.end();
    await close?.();
  });

  /** Runs every job waiting, and those they queue. */
  async function work(): Promise<void> {
    await runJobs(pool, tasks);
  }

  async function scope(tableId: string) {
    const table = await findLiveTable(db, tableId);
    if (!table) throw new Error("no table");
    return loadRowScope(
      db,
      { userId: owner, bindings: await loadBindings(db, owner) },
      table,
    );
  }

  async function rowsOf(tableId: string) {
    const page = await readPage(
      db,
      (await scope(tableId)).engine,
      { limit: 100, timeZone: "UTC", me: owner },
      { total: false },
    );
    return page.rows;
  }

  async function automation(
    name: string,
    trigger: AutomationTrigger,
    actions: AutomationAction[],
  ) {
    return saveAutomation(db, {
      tableId: tasksId,
      createdBy: owner,
      name,
      enabled: true,
      trigger,
      actions,
    });
  }

  async function stepsOf(automationId: string) {
    const runs = await db
      .selectFrom("automationRuns")
      .select(["status", "steps", "error"])
      .where("automationId", "=", automationId)
      .orderBy("startedAt")
      .execute();
    return runs;
  }

  const statusIs = (value: string) => ({
    conjunction: "and" as const,
    conditions: [{ column: "status", op: "is" as const, value }],
  });

  it("takes the branch the row's values pick", async () => {
    const saved = await automation("Triage", { type: "row_created" }, [
      {
        type: "branch",
        when: statusIs("done"),
        then: [{ type: "update_record", values: { note: "closed" } }],
        otherwise: [
          { type: "update_record", values: { note: "open {{name}}" } },
        ],
      },
    ]);
    expect(saved.webhookToken).toBeUndefined();
    await createRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [
        { values: { name: "A", status: "done" } },
        { values: { name: "B", status: "todo" } },
      ],
      meta,
    );
    await work();
    const notes = Object.fromEntries(
      (await rowsOf(tasksId)).map((row) => [row.name, row.note]),
    );
    expect(notes).toEqual({ A: "closed", B: "open B" });
    const runs = await stepsOf(saved.id);
    expect(runs.map((run) => run.status)).toEqual(["success", "success"]);
    expect(runs.flatMap((run) => run.steps?.map((step) => step.type))).toEqual(
      expect.arrayContaining([
        "1.branch:then",
        "1.branch:otherwise",
        "1.1.update_record",
      ]),
    );
    await setAutomationEnabled(db, owner, saved.id, false);
  });

  it("fails a step past a field's limit, naming the field and the limit", async () => {
    const saved = await automation("Too long", { type: "row_updated" }, [
      {
        type: "create_record",
        tableId: logId,
        // Each value fits, and the two written side by side do not.
        values: { note: "{{note}}{{note}}" },
      },
    ]);
    const before = (await rowsOf(logId)).length;
    const target = (await rowsOf(tasksId))[0];
    if (!target) throw new Error("no row");
    await updateRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [{ rowId: target.id, values: { note: "n".repeat(2_001) } }],
      meta,
    );
    await work();
    expect(await rowsOf(logId)).toHaveLength(before);
    const [run] = await stepsOf(saved.id);
    expect(run?.status).toBe("failed");
    expect(JSON.stringify(run?.steps)).toContain("Value too long: note: 4000");
    await setAutomationEnabled(db, owner, saved.id, false);
  });

  it("reads a template with no language: a point is canonical, two readings fail", async () => {
    const home = await findLiveTable(db, tasksId);
    if (!home) throw new Error("no table");
    const targetId = (
      await insertTable(db, owner, {
        baseId: home.baseId,
        name: "Targets",
        columns: [
          { name: "label", label: "Label", fieldType: "text" },
          { name: "qty", label: "Qty", fieldType: "number" },
          { name: "day", label: "Day", fieldType: "date" },
        ],
      })
    ).id;
    const play = async (values: Record<string, string>) => {
      const saved = await automation("Reading", { type: "row_updated" }, [
        { type: "create_record", tableId: targetId, values },
      ]);
      const target = (await rowsOf(tasksId))[0];
      if (!target) throw new Error("no row");
      await updateRows(
        { db, bus, log: () => undefined },
        await scope(tasksId),
        [
          {
            rowId: target.id,
            values: { note: randomBytes(4).toString("hex") },
          },
        ],
        meta,
      );
      await work();
      await setAutomationEnabled(db, owner, saved.id, false);
      const [run] = await stepsOf(saved.id);
      return run;
    };
    const fine = await play({ qty: "1.234", day: "13/04/2026" });
    expect(fine?.status).toBe("success");
    expect(await rowsOf(targetId)).toMatchObject([
      { qty: "1.234", day: "2026-04-13" },
    ]);
    const comma = await play({ qty: "1,234" });
    expect(comma?.status).toBe("failed");
    expect(JSON.stringify(comma?.steps)).toContain("Ambiguous number: qty");
    const date = await play({ day: "03/04/2026" });
    expect(date?.status).toBe("failed");
    expect(JSON.stringify(date?.steps)).toContain("Ambiguous date");
    expect(await rowsOf(targetId)).toHaveLength(1);
  });

  it("deletes a row, and a deleted row's trigger reads its values", async () => {
    const remover = await automation(
      "Remove obsolete",
      { type: "row_updated", columns: ["status"] },
      [
        {
          type: "branch",
          when: statusIs("obsolete"),
          then: [{ type: "delete_record" }],
        },
      ],
    );
    const mourner = await automation("Keep a trace", { type: "row_deleted" }, [
      {
        type: "create_record",
        tableId: logId,
        values: { note: "gone {{name}} {{record_id}}" },
      },
    ]);
    const rows = await rowsOf(tasksId);
    const target = rows.find((row) => row.name === "B");
    if (!target) throw new Error("no row B");
    await updateRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [{ rowId: target.id, values: { status: "obsolete" } }],
      meta,
    );
    await work();
    expect((await rowsOf(tasksId)).map((row) => row.name)).toEqual(["A"]);
    expect((await rowsOf(logId)).map((row) => row.note)).toEqual([
      `gone B ${target.id}`,
    ]);
    expect((await stepsOf(remover.id)).at(-1)?.steps).toEqual([
      { type: "1.branch:then", ok: true },
      { type: "1.1.delete_record", ok: true },
    ]);
    expect((await stepsOf(mourner.id)).map((run) => run.status)).toEqual([
      "success",
    ]);
    await setAutomationEnabled(db, owner, remover.id, false);
    await setAutomationEnabled(db, owner, mourner.id, false);
  });

  it("deletes a row only for an author who may delete it", async () => {
    const { baseId } = await db
      .selectFrom("dataTables")
      .select("baseId")
      .where("id", "=", tasksId)
      .executeTakeFirstOrThrow();
    // A role that writes rows and makes automations, and deletes nothing.
    const keeper = await createMadeRole(db, owner, {
      name: `Keeper ${suffix}`,
      permissions: ["rows.read", "rows.write", "automations.manage"],
    });
    const { id } = await db
      .insertInto("users")
      .values({ email: `keeper-${suffix}@example.com`, displayName: "Keeper" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await setMemberRole(db, owner, { baseId, userId: id, role: keeper });
    const remover = await saveAutomation(db, {
      tableId: tasksId,
      createdBy: id,
      name: "Clear it",
      enabled: true,
      trigger: { type: "row_created" },
      actions: [
        { type: "update_record", values: { note: "seen" } },
        { type: "delete_record" },
      ],
    });
    const [made] = await createRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [{ values: { name: "Stays", status: "todo" } }],
      meta,
    );
    await work();
    // What the author may do is done; what they may not is refused.
    const kept = (await rowsOf(tasksId)).find((row) => row.id === made);
    expect(kept?.note).toBe("seen");
    const [run] = await stepsOf(remover.id);
    expect(run?.status).toBe("failed");
    expect(run?.steps).toEqual([
      { type: "1.update_record", ok: true },
      expect.objectContaining({ type: "2.delete_record", ok: false }),
    ]);
    await setAutomationEnabled(db, owner, remover.id, false);
  });

  it("gives of a deleted row only what its author could read", async () => {
    const { baseId } = await db
      .selectFrom("dataTables")
      .select("baseId")
      .where("id", "=", tasksId)
      .executeTakeFirstOrThrow();
    const author = async (
      name: string,
      rules: Pick<Parameters<typeof narrowOn>[2], "rowFilter" | "columns">,
    ) => {
      const { id } = await db
        .insertInto("users")
        .values({ email: `${name}-${suffix}@example.com`, displayName: name })
        .returning("id")
        .executeTakeFirstOrThrow();
      await setMemberRole(db, owner, { baseId, userId: id, role: "editor" });
      await narrowOn(db, owner, { tableId: tasksId, userId: id, ...rules });
      const saved = await saveAutomation(db, {
        tableId: tasksId,
        createdBy: id,
        name,
        enabled: true,
        trigger: { type: "row_deleted" },
        actions: [
          {
            type: "create_record",
            tableId: logId,
            values: { note: `${name}: {{name}}/{{note}}/{{points}}` },
          },
        ],
      });
      return saved.id;
    };
    const everyField = await author("whole", { rowFilter: null, columns: [] });
    const byRow = await author("by-row", {
      rowFilter: statusIs("todo"),
      columns: [],
    });
    const byField = await author("by-field", {
      rowFilter: null,
      // "note" is not named: it is hidden.
      columns: [
        { column: "name", access: "read" },
        { column: "points", access: "read", rows: statusIs("todo") },
      ],
    });
    const ids = await createRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [
        {
          values: {
            name: "Kept apart",
            status: "secret",
            note: "a diagnosis",
            points: 7,
          },
        },
      ],
      meta,
    );
    const before = new Set((await rowsOf(logId)).map((row) => row.id));
    await deleteRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      ids,
      meta,
    );
    await work();
    const written = (await rowsOf(logId))
      .filter((row) => !before.has(row.id))
      .map((row) => row.note);
    expect(written.sort()).toEqual([
      // A field hidden, or shown on some rows only, gives nothing: which
      // rows those are is not asked of a row that is gone.
      "by-field: Kept apart//",
      "whole: Kept apart/a diagnosis/7",
    ]);
    // Nor is whether a rule reached it: the run does nothing.
    expect(await stepsOf(byRow)).toEqual([
      { status: "skipped", steps: [], error: "No row" },
    ]);
    for (const id of [everyField, byRow, byField]) {
      await setAutomationEnabled(db, owner, id, false);
    }
  });

  it("loops over the rows a filter keeps, from a webhook call", async () => {
    await createRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [
        { values: { name: "C", status: "done" } },
        { values: { name: "D", status: "todo" } },
      ],
      meta,
    );
    await work();
    const saved = await automation("Inbound", { type: "webhook" }, [
      {
        type: "for_each",
        tableId: tasksId,
        filter: statusIs("done"),
        limit: 10,
        actions: [
          {
            type: "update_record",
            values: { note: "{{body_who}} saw {{name}}" },
          },
          {
            type: "create_record",
            tableId: logId,
            values: { note: "loop {{name}} for {{body_order_id}}" },
          },
        ],
      },
    ]);
    const token = saved.webhookToken ?? "";
    expect(token).toMatch(/^aghook_[A-Za-z0-9_-]{43}$/);
    // The token is not kept: only its hash.
    const stored = await db
      .selectFrom("delegatedAccesses")
      .select("secretHash")
      .where("kind", "=", "inbound_hook")
      .where("automationId", "=", saved.id)
      .where("revokedAt", "is", null)
      .executeTakeFirstOrThrow();
    expect(stored.secretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.secretHash).not.toContain(token);

    expect(await queueWebhookRun(db, `aghook_${"x".repeat(43)}`, {})).toBe(
      false,
    );
    expect(await queueWebhookRun(db, "not-a-token", {})).toBe(false);
    expect(
      await queueWebhookRun(db, token, { who: "Ada", order: { id: 42 } }),
    ).toBe(true);
    await work();
    const notes = Object.fromEntries(
      (await rowsOf(tasksId)).map((row) => [row.name, row.note]),
    );
    expect(notes).toMatchObject({ A: "Ada saw A", C: "Ada saw C" });
    expect(notes.D).not.toBe("Ada saw D");
    expect(
      (await rowsOf(logId))
        .map((row) => row.note)
        .filter((note) => String(note).startsWith("loop")),
    ).toEqual(expect.arrayContaining(["loop A for 42", "loop C for 42"]));
    const [run] = await stepsOf(saved.id);
    expect(run?.status).toBe("success");
    expect(run?.steps?.[0]).toEqual({ type: "1.for_each:2", ok: true });

    // Saving again keeps the address; renewing it stops the old one.
    const again = await saveAutomation(db, {
      id: saved.id,
      tableId: tasksId,
      createdBy: owner,
      name: "Inbound",
      enabled: true,
      trigger: { type: "webhook" },
      actions: [{ type: "notify", users: [owner], message: "hi" }],
    });
    expect(again.webhookToken).toBeUndefined();
    const renewed = await renewAutomationWebhook(db, owner, saved.id);
    expect(await queueWebhookRun(db, token, {})).toBe(false);
    expect(await queueWebhookRun(db, renewed, {})).toBe(true);
    // A disabled automation answers as an unknown address does.
    await setAutomationEnabled(db, owner, saved.id, false);
    expect(await queueWebhookRun(db, renewed, {})).toBe(false);
  });

  it("refuses a condition without the value its field takes, and one kept before acts on no row", async () => {
    const table = await findLiveTable(db, tasksId);
    if (!table) throw new Error("no table");
    const touch = [{ type: "update_record" as const, values: { note: "all" } }];
    const loop = (filter: FilterGroup): AutomationAction => ({
      type: "for_each",
      tableId: tasksId,
      filter,
      limit: 10,
      actions: touch,
    });
    const manyPoints = {
      conjunction: "and" as const,
      conditions: [{ column: "points", op: "gt" as const, value: "many" }],
    };
    const none = { conjunction: "and" as const, conditions: [] };
    const asked = (
      trigger: AutomationTrigger,
      actions: AutomationAction[] = touch,
    ) => assertAutomation(db, table, { trigger, actions });
    await expect(
      asked({ type: "row_created" }, [
        { type: "branch", when: statusIs(""), then: touch }, // NOSONAR: a stored JSON key holding steps, never a function
      ]),
    ).rejects.toMatchObject({ code: "invalid_filter", detail: "status" });
    await expect(
      asked({ type: "webhook" }, [loop(manyPoints)]),
    ).rejects.toMatchObject({ code: "invalid_filter", detail: "points" });
    await expect(
      asked({ type: "enters_filter", filter: none }),
    ).rejects.toMatchObject({ code: "invalid_filter" });
    await expect(
      asked({ type: "enters_filter", filter: statusIs("done") }, [
        { type: "branch", when: statusIs("done"), then: touch }, // NOSONAR: a stored JSON key holding steps, never a function
        loop(statusIs("todo")),
      ]),
    ).resolves.toBeUndefined();

    // Kept before the check: each would have reached every row.
    const branch = await automation("Blank branch", { type: "row_created" }, [
      { type: "branch", when: statusIs(""), then: touch }, // NOSONAR: a stored JSON key holding steps, never a function
    ]);
    const entering = await automation(
      "Blank trigger",
      { type: "enters_filter", filter: statusIs("") },
      touch,
    );
    const looping = await automation("Blank loop", { type: "webhook" }, [
      loop(statusIs("")),
    ]);
    await createRows(
      { db, bus, log: () => undefined },
      await scope(tasksId),
      [{ values: { name: "E", status: "todo" } }],
      meta,
    );
    await work();
    expect(await queueWebhookRun(db, looping.webhookToken ?? "", {})).toBe(
      true,
    );
    await work();
    expect((await rowsOf(tasksId)).filter((row) => row.note === "all")).toEqual(
      [],
    );
    const [failed] = await stepsOf(branch.id);
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toBe("Invalid filter: status");
    expect(await stepsOf(entering.id)).toEqual([]);
    const [looped] = await stepsOf(looping.id);
    expect(looped?.status).toBe("failed");
    expect(looped?.steps?.[0]).toMatchObject({ type: "1.for_each", ok: false });
    for (const saved of [branch, entering, looping]) {
      await setAutomationEnabled(db, owner, saved.id, false);
    }
  });
});
