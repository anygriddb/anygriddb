/**
 * Rows dragged to another place in their table, through the real router
 * on a migrated database: they go beside the row given, in the order they
 * had; a sealed row stays where it is; and no one moves a row they may
 * not write, nor one their rule keeps from them.
 */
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

describe("rows moved", () => {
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
  const narrowed = browser();
  const viewer = browser();
  const stranger = browser();
  let baseId = "";
  let serial = 0;

  const account = (who: string) => ({
    email: `${who}-${suffix}@example.org`,
    displayName: who,
    password: PASSWORD,
  });

  /** A table of its own, its rows in this order: their ids by ref. */
  async function table(refs: readonly string[]) {
    serial += 1;
    const { id: tableId } = await owner.call().catalog.createTable({
      baseId,
      name: `Steps ${String(serial)}`,
      columns: [{ name: "ref", label: "Ref", fieldType: "text" }],
    });
    const ids: Record<string, string> = {};
    for (const ref of refs) {
      ids[ref] = (
        await owner.call().rows.insert({ tableId, values: { ref } })
      ).id;
    }
    const id = (ref: string) => ids[ref] ?? "";
    const order = async () =>
      (await owner.call().rows.read({ tableId, limit: 100 })).rows.map(
        (row) => row.ref,
      );
    return { tableId, id, order };
  }

  beforeAll(async () => {
    const created = await createTestDatabase("rows_move_router");
    db = created.db;
    close = created.close;
    await owner.signUpFirst(account("owner"));
    await enrollTotp(owner);
    baseId = (await owner.call().catalog.createBase({ name: "Plans" })).id;
    for (const [page, who, role] of [
      [editor, "editor", "editor"],
      [narrowed, "narrowed", "editor"],
      [viewer, "viewer", "viewer"],
    ] as const) {
      const userId = await signUpProved(page, db, account(who));
      await joinBase(db, { baseId, userId, role });
    }
    await signUpProved(stranger, db, account("stranger"));
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("puts rows beside the one given, in the order they had among themselves", async () => {
    const { tableId, id, order } = await table(["A", "B", "C", "D"]);
    const moved = await editor.call().rows.move({
      tableId,
      rowIds: [id("D"), id("C")],
      place: { before: id("B") },
    });
    expect(new Set(moved.ids)).toEqual(new Set([id("C"), id("D")]));
    expect(await order()).toEqual(["A", "C", "D", "B"]);
    await editor
      .call()
      .rows.move({ tableId, rowIds: [id("A")], place: { after: id("B") } });
    expect(await order()).toEqual(["C", "D", "B", "A"]);
  });

  it("leaves a sealed row where it is, and moves the others beside it", async () => {
    const { tableId, id, order } = await table(["A", "B", "C"]);
    const rowId = id("B");
    await owner.call().rows.setStatus({ tableId, rowId, status: "submitted" });
    await owner.call().rows.setStatus({ tableId, rowId, status: "locked" });
    expect(
      await errorCode(
        editor
          .call()
          .rows.move({ tableId, rowIds: [rowId], place: { after: id("C") } }),
      ),
    ).toBe("row_locked");
    expect(
      await errorCode(
        editor.call().rows.move({
          tableId,
          rowIds: [id("A"), rowId],
          place: { after: id("C") },
        }),
      ),
    ).toBe("row_locked");
    expect(await order()).toEqual(["A", "B", "C"]);
    await editor
      .call()
      .rows.move({ tableId, rowIds: [id("C")], place: { before: rowId } });
    expect(await order()).toEqual(["A", "C", "B"]);
  });

  it("moves nothing for who may not write the table, nor a row beside itself or not there", async () => {
    const { tableId, id, order } = await table(["A", "B", "C"]);
    const asked = { tableId, rowIds: [id("C")], place: { before: id("A") } };
    expect(await errorCode(viewer.call().rows.move(asked))).toBe(
      "access_denied",
    );
    expect(await errorCode(stranger.call().rows.move(asked))).toBe(
      "access_denied",
    );
    expect(
      await errorCode(
        editor
          .call()
          .rows.move({ tableId, rowIds: [id("A")], place: { after: id("A") } }),
      ),
    ).toBe("invalid_place");
    expect(
      await errorCode(
        editor.call().rows.move({
          tableId,
          rowIds: ["00000000-0000-4000-8000-000000000004"],
          place: { after: id("A") },
        }),
      ),
    ).toBe("no_row");
    expect(await order()).toEqual(["A", "B", "C"]);
  });

  it("moves no row a rule keeps from the writer, nor beside one", async () => {
    const { tableId, id, order } = await table(["A", "B", "C"]);
    const userId = (
      await db
        .selectFrom("users")
        .select("id")
        .where("email", "=", account("narrowed").email)
        .executeTakeFirstOrThrow()
    ).id;
    await owner.call().catalog.splitBaseRole({ baseId, userId });
    await owner.call().catalog.setTableAcl({
      tableId,
      userId,
      rowFilter: {
        conjunction: "or",
        conditions: [
          { column: "ref", op: "is", value: "A" },
          { column: "ref", op: "is", value: "B" },
        ],
      },
      columns: [],
    });
    expect(
      await errorCode(
        narrowed.call().rows.move({
          tableId,
          rowIds: [id("C")],
          place: { before: id("A") },
        }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        narrowed
          .call()
          .rows.move({ tableId, rowIds: [id("A")], place: { after: id("C") } }),
      ),
    ).toBe("access_denied");
    expect(await order()).toEqual(["A", "B", "C"]);
    // Within the rule, the rows move.
    await narrowed
      .call()
      .rows.move({ tableId, rowIds: [id("A")], place: { after: id("B") } });
    expect(await order()).toEqual(["B", "A", "C"]);
  });
});
