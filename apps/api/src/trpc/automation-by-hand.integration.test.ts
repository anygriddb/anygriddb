/**
 * An automation someone starts: a button pressed acts as the automation's
 * author, on a row the presser's rule lets them write and through a
 * button they see; a run started now acts as whoever started it. Neither
 * reaches, through someone else's automation, a row or a right their own
 * role and rules keep from them. Nor do its runs, or a webhook's
 * deliveries, tell them which of those rows changed, or what was done on
 * them.
 */
import type { AutomationAction, Permission } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAudit } from "../data/audit-context.js";
import { writeSettings } from "../settings.js";
import { adminBench } from "./admin-bench.test-helpers.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const DISCHARGE: AutomationAction[] = [
  { type: "update_record", values: { state: "discharged" } },
];
const NORTH = {
  conjunction: "and" as const,
  conditions: [{ column: "ward", op: "is" as const, value: "north" }],
};

describe("an automation started by hand", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  const { browser, account, start } = adminBench(
    "automation_by_hand",
    PASSWORD,
  );
  let owner: TestBrowser;
  let nurse: TestBrowser;
  let keeper: TestBrowser;
  let planner: TestBrowser;
  let ownerId = "";
  let tableId = "";
  let button = "";
  let archive = "";
  let flow = "";

  const stateOf = async (rowId: string) =>
    (await owner.call().rows.read({ tableId, limit: 100 })).rows.find(
      (row) => row.id === rowId,
    )?.state ?? null;
  const patient = async (title: string, ward: string) =>
    (await owner.call().rows.insert({ tableId, values: { title, ward } })).id;
  const runsOf = async (automationId: string) =>
    (await owner.call().automations.runs({ automationId })).runs;
  const press = (who: TestBrowser, rowId: string, column = button) =>
    who.call().automations.pressButton({ tableId, rowId, column });

  /** A made role given on the table alone, where a rule then narrows it. */
  async function madeOnTable(
    who: TestBrowser,
    name: string,
    permissions: Permission[],
    admin: TestBrowser,
  ): Promise<string> {
    const userId = await signUpProved(who, db, account(name));
    const role = await admin.call().admin.roles.create({ name, permissions });
    await withAudit(db, { userId: ownerId, tableId, source: "web" }, (tx) =>
      tx
        .insertInto("attributions")
        .values({
          userId,
          madeRoleId: role.id,
          scope: "table",
          scopeId: tableId,
          givenBy: ownerId,
        })
        .execute(),
    );
    return userId;
  }

  beforeAll(async () => {
    const bench = await start();
    ({ db, close } = bench);
    owner = browser();
    ownerId = await signUpProved(owner, db, account("owner"));
    await enrollTotp(owner);
    const baseId = (await owner.call().catalog.createBase({ name: "Wards" }))
      .id;
    tableId = (
      await owner.call().catalog.createTable({
        baseId,
        name: "Patients",
        columns: [
          { name: "title", label: "Title", fieldType: "text" },
          { name: "ward", label: "Ward", fieldType: "text" },
          { name: "state", label: "State", fieldType: "text" },
        ],
      })
    ).id;
    const buttonField = async (label: string) =>
      (
        await owner.call().catalog.addColumn({
          tableId,
          label,
          fieldType: "button",
          config: { button: { label, action: "run_automation" } },
        })
      ).name;
    button = await buttonField("Discharge");
    archive = await buttonField("Archive");
    flow = (
      await owner.call().automations.create({
        tableId,
        name: "Discharge",
        enabled: true,
        trigger: { type: "button", column: button },
        actions: DISCHARGE,
      })
    ).id;
    await owner.call().automations.create({
      tableId,
      name: "Archive",
      enabled: true,
      trigger: { type: "button", column: archive },
      actions: DISCHARGE,
    });

    // A nurse writes her ward's rows, and does not see the archive's button.
    nurse = browser();
    const nurseId = await signUpProved(nurse, db, account("nurse"));
    await joinBase(db, { baseId, userId: nurseId, role: "editor" });
    await owner.call().catalog.splitBaseRole({ baseId, userId: nurseId });
    await owner.call().catalog.setTableAcl({
      tableId,
      userId: nurseId,
      rowFilter: NORTH,
      columns: [
        ...["title", "ward", "state", button].map((column) => ({
          column,
          access: "write" as const,
        })),
        { column: archive, access: "hide" },
      ],
    });

    // One who manages automations and writes no row; one who writes the
    // north ward's rows only, and manages its automations and webhooks.
    keeper = browser();
    await madeOnTable(
      keeper,
      "keeper",
      ["rows.read", "automations.manage"],
      bench.admin,
    );
    planner = browser();
    const plannerId = await madeOnTable(
      planner,
      "planner",
      ["rows.read", "rows.write", "automations.manage", "webhooks.manage"],
      bench.admin,
    );
    await owner.call().catalog.setTableAcl({
      tableId,
      userId: plannerId,
      rowFilter: NORTH,
      columns: [],
    });
  }, 180_000);

  afterAll(async () => {
    await close?.();
  });

  it("presses a button on a row the presser's rule lets them write", async () => {
    const mine = await patient("Ada", "north");
    expect(await press(nurse, mine)).toEqual({
      results: [{ status: "success" }],
    });
    expect(await stateOf(mine)).toBe("discharged");
  });

  it("presses no button on a row the presser's rule keeps from them", async () => {
    const theirs = await patient("Bea", "south");
    const before = (await runsOf(flow)).length;
    expect(await errorCode(press(nurse, theirs))).toBe("access_denied");
    expect(await stateOf(theirs)).toBeNull();
    expect(await runsOf(flow)).toHaveLength(before);
  });

  it("presses no button the presser does not see", async () => {
    const mine = await patient("Cid", "north");
    expect(await errorCode(press(nurse, mine, archive))).toBe(
      "invalid_automation",
    );
    expect(await stateOf(mine)).toBeNull();
  });

  it("runs now as whoever starts it: without the right to write rows, nothing is written", async () => {
    const mine = await patient("Dee", "north");
    expect(
      await keeper
        .call()
        .automations.runNow({ automationId: flow, rowId: mine }),
    ).toEqual({ status: "failed", error: "Access denied" });
    expect(await stateOf(mine)).toBeNull();
  });

  it("runs now on no row the starter's rule keeps from them", async () => {
    const theirs = await patient("Eve", "south");
    expect(
      await planner
        .call()
        .automations.runNow({ automationId: flow, rowId: theirs }),
    ).toEqual({ status: "skipped", error: "No row" });
    expect(await stateOf(theirs)).toBeNull();
  });

  it("runs now, as whoever starts it, on a row their rule lets them write", async () => {
    const mine = await patient("Fay", "north");
    expect(
      await planner
        .call()
        .automations.runNow({ automationId: flow, rowId: mine }),
    ).toEqual({ status: "success" });
    expect(await stateOf(mine)).toBe("discharged");
    expect((await runsOf(flow))[0]).toMatchObject({
      rowId: mine,
      trigger: "manual",
      triggeredBy: "planner",
    });
  });

  describe("its runs and a webhook's deliveries, under a row rule", () => {
    it("name to the manager only the rows their rule lets them read, and tell nothing of what was done on the others", async () => {
      await writeSettings(db, ownerId, { automationScripts: true });
      const telling = (
        await owner.call().automations.create({
          tableId,
          name: "Telling",
          enabled: true,
          trigger: {
            type: "schedule",
            every: "week",
            at: "09:00",
            weekday: 0,
            timeZone: "UTC",
          },
          actions: [
            {
              type: "run_script",
              code: 'console.log("Seen", input.values.title); throw new Error(input.values.title);',
            },
          ],
        })
      ).id;
      const south = await patient("Gus", "south");
      const north = await patient("Hal", "north");
      for (const rowId of [south, north]) {
        await owner.call().automations.runNow({ automationId: telling, rowId });
      }
      const told = (
        await planner.call().automations.runs({ automationId: telling })
      ).runs;
      expect(JSON.stringify(told)).not.toContain("Gus");
      expect(told).toEqual([
        expect.objectContaining({
          rowId: north,
          status: "failed",
          error: "Error: Hal (line 1)",
          steps: [
            {
              type: "1.run_script",
              ok: false,
              error: "Error: Hal (line 1)",
              log: ["Seen Hal"],
            },
          ],
        }),
        expect.objectContaining({
          rowId: null,
          status: "failed",
          error: null,
          steps: [{ type: "1.run_script", ok: false }],
        }),
      ]);
      // Whoever no rule narrows is told both.
      expect((await runsOf(telling)).map((run) => run.rowId)).toEqual([
        north,
        south,
      ]);
    });

    it("name to the manager only the rows their rule lets them read, among a webhook's deliveries", async () => {
      const { id: webhookId } = await owner.call().catalog.createWebhook({
        tableId,
        kind: "smtp",
        target: "ward-desk@example.org",
        events: ["delete"],
        name: "Ward desk",
      });
      const south = await patient("Ida", "south");
      const north = await patient("Jon", "north");
      await db
        .insertInto("deliveries")
        .values(
          [south, north, null].map((rowId) => ({
            webhookId,
            event: "delete",
            rowId,
          })),
        )
        .execute();
      const told = async (who: TestBrowser) =>
        (await who.call().catalog.webhookDeliveries({ webhookId })).deliveries
          .map((delivery) => delivery.rowId)
          .sort();
      expect(await told(planner)).toEqual([north, null, null].sort());
      expect(await told(owner)).toEqual([south, north, null].sort());
    });
  });
});
