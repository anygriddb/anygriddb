/**
 * An automation's life on its settings page and in the grid, through the
 * real router on a migrated database: run now to try it, its history of
 * runs, turned off and on, deleted, and a button cell pressed. Who manages
 * a table's automations does each; who only writes its rows presses a
 * button, and the automation still acts as its author.
 */
import type { AutomationAction, AutomationTrigger } from "@anygriddb/core";
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import type { Env } from "../env.js";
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
const MARK: AutomationAction[] = [
  { type: "update_record", values: { state: "checked" } },
];

describe("an automation run, listed, turned off, deleted, and pressed", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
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
  const stranger = browser();
  let baseId = "";
  let serial = 0;

  const account = (who: string, displayName: string) => ({
    email: `${who}-${suffix}@example.org`,
    displayName,
    password: PASSWORD,
  });

  /** A button field whose press runs the automations behind it. */
  const buttonField = async (tableId: string, label: string) =>
    (
      await owner.call().catalog.addColumn({
        tableId,
        label,
        fieldType: "button",
        config: { button: { label, action: "run_automation" } },
      })
    ).name;

  /** A table of its own, with a button field, and one row. */
  async function table(): Promise<{
    tableId: string;
    button: string;
    rowId: string;
  }> {
    serial += 1;
    const { id: tableId } = await owner.call().catalog.createTable({
      baseId,
      name: `Tasks ${String(serial)}`,
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "state", label: "State", fieldType: "text" },
      ],
    });
    const button = await buttonField(tableId, "Check");
    const { id: rowId } = await owner
      .call()
      .rows.insert({ tableId, values: { title: "Write the report" } });
    return { tableId, button, rowId };
  }

  async function automation(
    tableId: string,
    trigger: AutomationTrigger,
  ): Promise<string> {
    const { id } = await owner.call().automations.create({
      tableId,
      name: `Flow ${String(serial)}`,
      enabled: true,
      trigger,
      actions: MARK,
    });
    return id;
  }

  const stateOf = async (tableId: string, rowId: string) =>
    (await owner.call().rows.read({ tableId, limit: 10 })).rows.find(
      (row) => row.id === rowId,
    )?.state;

  const listed = async (tableId: string) =>
    (await owner.call().automations.list({ tableId })).automations;

  /** A click on a button cell, by who writes the rows. */
  const press = (tableId: string, rowId: string, column: string) =>
    editor.call().automations.pressButton({ tableId, rowId, column });

  const runsOf = async (automationId: string) =>
    (await owner.call().automations.runs({ automationId })).runs;

  beforeAll(async () => {
    const created = await createTestDatabase("automations_router");
    db = created.db;
    close = created.close;
    await owner.signUpFirst(account("owner", "Olive Owner"));
    await enrollTotp(owner);
    baseId = (await owner.call().catalog.createBase({ name: "Flows" })).id;
    for (const [page, who, name, role] of [
      [editor, "editor", "Ed Editor", "editor"],
      [viewer, "viewer", "Vera Viewer", "viewer"],
    ] as const) {
      const userId = await signUpProved(page, db, account(who, name));
      await joinBase(db, { baseId, userId, role });
    }
    await signUpProved(stranger, db, account("stranger", "Sam Stranger"));
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("runs an automation now, keeps the run with who started it, and says why one held by a field in the trash did nothing", async () => {
    const { tableId, rowId } = await table();
    const id = await automation(tableId, { type: "row_created" });
    await owner.call().catalog.deleteColumn({ tableId, name: "state" });
    expect(
      await owner.call().automations.runNow({ automationId: id, rowId }),
    ).toEqual({ status: "failed", error: "Field gone" });
    expect(await runsOf(id)).toMatchObject([
      {
        rowId,
        trigger: "manual",
        status: "failed",
        error: "Field gone",
        triggeredBy: "Olive Owner",
      },
    ]);
  });

  it("runs nothing now for whoever may not manage the table's automations", async () => {
    const { tableId, rowId } = await table();
    const id = await automation(tableId, { type: "row_created" });
    const asked = { automationId: id, rowId };
    expect(await errorCode(editor.call().automations.runNow(asked))).toBe(
      "access_denied",
    );
    expect(await errorCode(viewer.call().automations.runNow(asked))).toBe(
      "access_denied",
    );
    expect(await errorCode(stranger.call().automations.runNow(asked))).toBe(
      "no_row",
    );
    expect(
      await errorCode(
        owner.call().automations.runNow({
          automationId: "00000000-0000-4000-8000-000000000002",
          rowId,
        }),
      ),
    ).toBe("no_row");
    expect(await stateOf(tableId, rowId)).toBeNull();
    expect(await runsOf(id)).toEqual([]);
  });

  it("lists an automation's runs newest first, as many as asked, and no other's", async () => {
    const { tableId, button, rowId } = await table();
    const { id: later } = await owner
      .call()
      .rows.insert({ tableId, values: { title: "Send it" } });
    const id = await automation(tableId, { type: "button", column: button });
    const otherButton = await buttonField(tableId, "Other");
    await automation(tableId, { type: "button", column: otherButton });
    await press(tableId, rowId, button);
    await press(tableId, later, button);
    await press(tableId, rowId, otherButton);
    expect((await runsOf(id)).map((run) => run.rowId)).toEqual([later, rowId]);
    const newest = await owner
      .call()
      .automations.runs({ automationId: id, limit: 1 });
    expect(newest.runs.map((run) => run.rowId)).toEqual([later]);
  });

  it("shows no run to whoever may not manage the table's automations", async () => {
    const { tableId, button, rowId } = await table();
    const id = await automation(tableId, { type: "button", column: button });
    await press(tableId, rowId, button);
    expect(
      await errorCode(editor.call().automations.runs({ automationId: id })),
    ).toBe("access_denied");
    expect(
      await errorCode(viewer.call().automations.runs({ automationId: id })),
    ).toBe("access_denied");
    expect(
      await errorCode(stranger.call().automations.runs({ automationId: id })),
    ).toBe("no_row");
  });

  it("turns an automation off, which its button then no longer runs, and on again", async () => {
    const { tableId, button, rowId } = await table();
    const id = await automation(tableId, { type: "button", column: button });
    const press = () =>
      editor.call().automations.pressButton({ tableId, rowId, column: button });
    expect(
      await owner
        .call()
        .automations.setEnabled({ automationId: id, enabled: false }),
    ).toEqual({ ok: true });
    expect((await listed(tableId)).map((item) => item.enabled)).toEqual([
      false,
    ]);
    expect(await errorCode(press())).toBe("invalid_automation");
    expect(await stateOf(tableId, rowId)).toBeNull();

    await owner
      .call()
      .automations.setEnabled({ automationId: id, enabled: true });
    expect((await listed(tableId)).map((item) => item.enabled)).toEqual([true]);
    expect((await press()).results).toEqual([{ status: "success" }]);
    expect(await stateOf(tableId, rowId)).toBe("checked");
  });

  it("turns nothing off for whoever may not manage the table's automations", async () => {
    const { tableId } = await table();
    const id = await automation(tableId, { type: "row_created" });
    const asked = { automationId: id, enabled: false };
    expect(await errorCode(editor.call().automations.setEnabled(asked))).toBe(
      "access_denied",
    );
    expect(await errorCode(stranger.call().automations.setEnabled(asked))).toBe(
      "no_row",
    );
    expect((await listed(tableId)).map((item) => item.enabled)).toEqual([true]);
  });

  it("deletes an automation, its history with it", async () => {
    const { tableId, button, rowId } = await table();
    const kept = await automation(tableId, { type: "row_created" });
    const id = await automation(tableId, { type: "button", column: button });
    await press(tableId, rowId, button);
    expect(await runsOf(id)).toHaveLength(1);
    expect(await owner.call().automations.delete({ automationId: id })).toEqual(
      { ok: true },
    );
    expect((await listed(tableId)).map((item) => item.id)).toEqual([kept]);
    expect(
      await errorCode(owner.call().automations.runs({ automationId: id })),
    ).toBe("no_row");
    expect(
      await errorCode(owner.call().automations.delete({ automationId: id })),
    ).toBe("no_row");
  });

  it("deletes nothing for whoever may not manage the table's automations", async () => {
    const { tableId } = await table();
    const id = await automation(tableId, { type: "row_created" });
    expect(
      await errorCode(editor.call().automations.delete({ automationId: id })),
    ).toBe("access_denied");
    expect(
      await errorCode(stranger.call().automations.delete({ automationId: id })),
    ).toBe("no_row");
    expect((await listed(tableId)).map((item) => item.id)).toEqual([id]);
  });

  it("runs a button's automation for whoever writes the rows, once for a double click", async () => {
    const { tableId, button, rowId } = await table();
    const id = await automation(tableId, { type: "button", column: button });
    const press = () =>
      editor.call().automations.pressButton({ tableId, rowId, column: button });
    expect(await press()).toEqual({ results: [{ status: "success" }] });
    expect(await stateOf(tableId, rowId)).toBe("checked");
    expect(await press()).toEqual({
      results: [{ status: "skipped", error: "Rate limit" }],
    });
    const runs = await runsOf(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      rowId,
      trigger: "button",
      triggeredBy: "Ed Editor",
    });
  });

  it("presses no button for who may not write the rows, nor a field that is no button", async () => {
    const { tableId, button, rowId } = await table();
    const id = await automation(tableId, { type: "button", column: button });
    expect(
      await errorCode(
        viewer
          .call()
          .automations.pressButton({ tableId, rowId, column: button }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        stranger
          .call()
          .automations.pressButton({ tableId, rowId, column: button }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        editor
          .call()
          .automations.pressButton({ tableId, rowId, column: "title" }),
      ),
    ).toBe("invalid_automation");
    // A button no automation is behind.
    const lone = await buttonField(tableId, "Spare");
    expect(
      await errorCode(
        editor.call().automations.pressButton({ tableId, rowId, column: lone }),
      ),
    ).toBe("invalid_automation");
    expect(await stateOf(tableId, rowId)).toBeNull();
    expect(await runsOf(id)).toEqual([]);
  });
});
