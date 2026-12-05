/**
 * Comments on a row a member's rule keeps from them, through the API: not
 * counted for them, and not theirs to change or delete, their own
 * included; on a row the rule lets them see, all of it as before.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  plainBrowsers,
  signUpProved,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const PASSWORD = "correct horse battery staple";

describe("comments under a member's row rule", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  const browser = plainBrowsers(() => db);
  const owner = browser();
  const commenter = browser();
  const reader = browser();
  let tableId = "";
  let readerId = "";
  /** A row the rule lets the commenter see. */
  let shown = "";
  /** A row they commented on, which then left their rule. */
  let left = "";
  let mine = "";
  let ownersOwn = "";

  const bodyOf = async (commentId: string) =>
    await db
      .selectFrom("comments")
      .select(["body", "deletedAt"])
      .where("id", "=", commentId)
      .executeTakeFirstOrThrow();
  const notices = async () =>
    Number(
      (
        await db
          .selectFrom("notifications")
          .select((eb) => eb.fn.countAll<string>().as("total"))
          .where("userId", "=", readerId)
          .executeTakeFirstOrThrow()
      ).total,
    );
  const naming = (body: string) => `@[Rae](${readerId}) ${body}`;

  beforeAll(async () => {
    const created = await createTestDatabase("comment_rules");
    db = created.db;
    close = created.close;
    await owner.signUpFirst({
      email: `owner-${suffix}@example.org`,
      displayName: "Olive Owner",
      password: PASSWORD,
    });
    await enrollTotp(owner);
    const baseId = (await owner.call().catalog.createBase({ name: "Lab" })).id;
    tableId = (
      await owner.call().catalog.createTable({
        baseId,
        name: "Samples",
        columns: [{ name: "ref", label: "Ref", fieldType: "text" }],
      })
    ).id;
    shown = (
      await owner.call().rows.insert({ tableId, values: { ref: "open" } })
    ).id;
    left = (
      await owner.call().rows.insert({ tableId, values: { ref: "open" } })
    ).id;
    const commenterId = await signUpProved(commenter, db, {
      email: `commenter-${suffix}@example.org`,
      displayName: "Cam Commenter",
      password: PASSWORD,
    });
    await joinBase(db, { baseId, userId: commenterId, role: "commenter" });
    await owner.call().catalog.splitBaseRole({ baseId, userId: commenterId });
    await owner.call().catalog.setTableAcl({
      tableId,
      userId: commenterId,
      rowFilter: {
        conjunction: "and",
        conditions: [{ column: "ref", op: "is", value: "open" }],
      },
      columns: [],
    });
    readerId = await signUpProved(reader, db, {
      email: `reader-${suffix}@example.org`,
      displayName: "Rae Reader",
      password: PASSWORD,
    });
    await joinBase(db, { baseId, userId: readerId, role: "viewer" });
    mine = (
      await commenter
        .call()
        .rows.addComment({ tableId, rowId: left, body: "Mine, said early" })
    ).id;
    ownersOwn = (
      await owner.call().rows.addComment({ tableId, rowId: left, body: "Two" })
    ).id;
    await owner.call().rows.addComment({ tableId, rowId: shown, body: "One" });
    // The row leaves the commenter's rule: they no longer read it.
    await owner.call().rows.updateMany({
      tableId,
      updates: [{ rowId: left, values: { ref: "closed" } }],
    });
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("counts for the member only the rows their rule lets them read", async () => {
    expect(
      await commenter
        .call()
        .rows.commentCounts({ tableId, rowIds: [shown, left] }),
    ).toEqual({ counts: { [shown]: 1 } });
    expect(
      await owner.call().rows.commentCounts({ tableId, rowIds: [shown, left] }),
    ).toEqual({ counts: { [shown]: 1, [left]: 2 } });
  });

  it("does not let the member change their comment on a row kept from them, nor name anyone there", async () => {
    const before = await notices();
    expect(
      await errorCode(
        commenter.call().rows.updateComment({
          commentId: mine,
          body: naming("changed after the rule"),
        }),
      ),
    ).toBe("access_denied");
    expect(await bodyOf(mine)).toMatchObject({ body: "Mine, said early" });
    expect(await notices()).toBe(before);
  });

  it("does not let the member delete their comment on a row kept from them", async () => {
    expect(
      await errorCode(commenter.call().rows.deleteComment({ commentId: mine })),
    ).toBe("access_denied");
    expect(await bodyOf(mine)).toMatchObject({ deletedAt: null });
  });

  it("lets the member change, name in, and delete their comment on a row they see", async () => {
    const own = (
      await commenter
        .call()
        .rows.addComment({ tableId, rowId: shown, body: "Draft" })
    ).id;
    const before = await notices();
    expect(
      await errorCode(
        commenter
          .call()
          .rows.updateComment({ commentId: own, body: naming("checked") }),
      ),
    ).toBe("ok");
    expect(await bodyOf(own)).toMatchObject({ body: naming("checked") });
    expect(await notices()).toBe(before + 1);
    expect(
      await errorCode(commenter.call().rows.deleteComment({ commentId: own })),
    ).toBe("ok");
    expect((await bodyOf(own)).deletedAt).not.toBeNull();
  });

  it("leaves the base's owner free to act on that row's comments", async () => {
    expect(
      await errorCode(
        owner
          .call()
          .rows.updateComment({ commentId: ownersOwn, body: "Two, amended" }),
      ),
    ).toBe("ok");
    expect(
      await errorCode(
        owner.call().rows.deleteComment({ commentId: ownersOwn }),
      ),
    ).toBe("ok");
    expect(await bodyOf(ownersOwn)).toMatchObject({ body: "Two, amended" });
    expect((await bodyOf(ownersOwn)).deletedAt).not.toBeNull();
  });
});
