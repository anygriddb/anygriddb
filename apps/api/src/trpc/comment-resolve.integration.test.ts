/**
 * A thread of comments resolved and opened again, through the API: by
 * anyone who may comment on its row, said with who did it, opened again
 * by a reply; and refused to whoever may only read, to a member whose
 * rule keeps the row from them, of a reply, and of a deleted comment.
 * Comments on a row a member's rule keeps from them are not counted for
 * them, nor theirs to change or delete, their own included.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import { resolveComment } from "../data/comments.js";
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

describe("a thread of comments, resolved and opened again", () => {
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
  const commenter = browser();
  const viewer = browser();
  const stranger = browser();
  let tableId = "";
  let viewerId = "";
  let open = "";
  let kept = "";
  let thread = "";
  let reply = "";

  const read = async (rowId: string) =>
    (await owner.call().rows.comments({ tableId, rowId })).comments;

  beforeAll(async () => {
    const created = await createTestDatabase("comment_resolve");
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
    open = (
      await owner.call().rows.insert({ tableId, values: { ref: "open" } })
    ).id;
    kept = (
      await owner.call().rows.insert({ tableId, values: { ref: "kept" } })
    ).id;
    const accounts = [
      [commenter, "commenter", "Cam Commenter"],
      [viewer, "viewer", "Vic Viewer"],
    ] as const;
    for (const [page, role, displayName] of accounts) {
      const email = `${role}-${suffix}@example.org`;
      const userId = await signUpProved(page, db, {
        email,
        displayName,
        password: PASSWORD,
      });
      await joinBase(db, { baseId, userId, role });
      if (role === "viewer") viewerId = userId;
      if (role === "commenter") {
        // The commenter reads the open row, and not the one kept from them.
        await owner.call().catalog.splitBaseRole({ baseId, userId });
        await owner.call().catalog.setTableAcl({
          tableId,
          userId,
          rowFilter: {
            conjunction: "and",
            conditions: [{ column: "ref", op: "is", value: "open" }],
          },
          columns: [],
        });
      }
    }
    await signUpProved(stranger, db, {
      email: `stranger-${suffix}@example.org`,
      displayName: "Sam Stranger",
      password: PASSWORD,
    });
    thread = (
      await owner
        .call()
        .rows.addComment({ tableId, rowId: open, body: "Check the label" })
    ).id;
    reply = (
      await commenter.call().rows.addComment({
        tableId,
        rowId: open,
        body: "Done",
        parentId: thread,
      })
    ).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("is resolved by anyone who may comment, and says who did", async () => {
    expect((await read(open))[0]).toMatchObject({
      id: thread,
      resolvedAt: null,
      resolvedByName: null,
    });
    await commenter
      .call()
      .rows.resolveComment({ commentId: thread, resolved: true });
    const [first, second] = await read(open);
    expect(first).toMatchObject({
      id: thread,
      resolvedByName: "Cam Commenter",
    });
    expect(Date.parse(first?.resolvedAt ?? "")).toBeGreaterThan(
      Date.now() - 60_000,
    );
    // A reply is of its thread: it carries nothing of its own.
    expect(second).toMatchObject({ id: reply, resolvedAt: null });

    // Resolved again by someone else: the first to do it stays.
    await owner
      .call()
      .rows.resolveComment({ commentId: thread, resolved: true });
    expect((await read(open))[0]).toMatchObject({
      resolvedAt: first?.resolvedAt,
      resolvedByName: "Cam Commenter",
    });
  });

  it("is opened again by hand, or by a reply", async () => {
    await owner
      .call()
      .rows.resolveComment({ commentId: thread, resolved: false });
    expect((await read(open))[0]).toMatchObject({
      resolvedAt: null,
      resolvedByName: null,
    });
    await owner
      .call()
      .rows.resolveComment({ commentId: thread, resolved: true });
    expect((await read(open))[0]?.resolvedAt).not.toBeNull();
    await commenter.call().rows.addComment({
      tableId,
      rowId: open,
      body: "One more thing",
      parentId: thread,
    });
    expect((await read(open))[0]).toMatchObject({
      resolvedAt: null,
      resolvedByName: null,
    });
  });

  it("is refused to whoever may only read, or has no part in the base", async () => {
    expect(
      await errorCode(
        viewer
          .call()
          .rows.resolveComment({ commentId: thread, resolved: true }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        stranger
          .call()
          .rows.resolveComment({ commentId: thread, resolved: true }),
      ),
    ).toBe("no_row");
    expect((await read(open))[0]?.resolvedAt).toBeNull();
  });

  it("is refused on a row the member's rule keeps from them", async () => {
    const hidden = (
      await owner
        .call()
        .rows.addComment({ tableId, rowId: kept, body: "Not theirs" })
    ).id;
    expect(
      await errorCode(
        commenter
          .call()
          .rows.resolveComment({ commentId: hidden, resolved: true }),
      ),
    ).toBe("access_denied");
    expect((await read(kept))[0]?.resolvedAt).toBeNull();
  });

  it("is refused of a reply, of a deleted comment, and of none", async () => {
    expect(
      await errorCode(
        owner.call().rows.resolveComment({ commentId: reply, resolved: true }),
      ),
    ).toBe("invalid_comment");
    const gone = (
      await owner
        .call()
        .rows.addComment({ tableId, rowId: open, body: "A mistake" })
    ).id;
    await owner.call().rows.deleteComment({ commentId: gone });
    expect(
      await errorCode(
        owner.call().rows.resolveComment({ commentId: gone, resolved: true }),
      ),
    ).toBe("invalid_comment");
    expect(
      await errorCode(
        owner.call().rows.resolveComment({
          commentId: "11111111-1111-4111-8111-111111111111",
          resolved: true,
        }),
      ),
    ).toBe("no_row");
  });

  it("is refused on a row that does not exist, and tells nobody", async () => {
    const notified = async () =>
      Number(
        (
          await db
            .selectFrom("notifications")
            .select((eb) => eb.fn.countAll<string>().as("total"))
            .executeTakeFirstOrThrow()
        ).total,
      );
    const before = await notified();
    const missing = "11111111-1111-4111-8111-111111111111";
    expect(
      await errorCode(
        owner.call().rows.addComment({
          tableId,
          rowId: missing,
          body: "@[Cam](00000000-0000-4000-8000-000000000001) nowhere",
        }),
      ),
    ).toBe("no_row");
    const stored = await db
      .selectFrom("comments")
      .select("id")
      .where("rowId", "=", missing)
      .execute();
    expect(stored).toEqual([]);
    expect(await notified()).toBe(before);
  });

  it("is refused as a reply to a deleted comment", async () => {
    const gone = (
      await owner
        .call()
        .rows.addComment({ tableId, rowId: open, body: "Withdrawn" })
    ).id;
    await owner.call().rows.deleteComment({ commentId: gone });
    expect(
      await errorCode(
        commenter.call().rows.addComment({
          tableId,
          rowId: open,
          body: "Too late",
          parentId: gone,
        }),
      ),
    ).toBe("invalid_comment");
    const replies = await db
      .selectFrom("comments")
      .select("id")
      .where("parentId", "=", gone)
      .execute();
    expect(replies).toEqual([]);
  });

  it("is taken on a live row, and as a reply to a live comment", async () => {
    const first = await commenter
      .call()
      .rows.addComment({ tableId, rowId: open, body: "Still here" });
    const answer = await owner.call().rows.addComment({
      tableId,
      rowId: open,
      body: "Noted",
      parentId: first.id,
    });
    expect(answer.id).toEqual(expect.any(String));
  });

  it("keeps a thread resolved when the account that resolved it is deleted", async () => {
    await owner
      .call()
      .rows.resolveComment({ commentId: thread, resolved: false });
    const leaving = await db
      .insertInto("users")
      .values({ email: `leaving-${suffix}@example.org`, displayName: "Lee" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await resolveComment(db, {
      commentId: thread,
      userId: leaving.id,
      resolved: true,
    });
    expect((await read(open))[0]?.resolvedByName).toBe("Lee");
    // Who resolved is forgotten with the account; that it was, is not.
    await db.deleteFrom("users").where("id", "=", leaving.id).execute();
    const [first] = await read(open);
    expect(first?.resolvedByName).toBeNull();
    expect(first?.resolvedAt).not.toBeNull();
  });

  describe("on a row that left the member's rule", () => {
    const bodyOf = async (commentId: string) =>
      await db
        .selectFrom("comments")
        .select(["body", "deletedAt"])
        .where("id", "=", commentId)
        .executeTakeFirstOrThrow();
    const notices = async () =>
      (
        await db
          .selectFrom("notifications")
          .select("id")
          .where("userId", "=", viewerId)
          .execute()
      ).length;
    const naming = (body: string) => `@[Vic](${viewerId}) ${body}`;
    let left = "";
    let theirs = "";
    let ownersOwn = "";

    beforeAll(async () => {
      left = (
        await owner.call().rows.insert({ tableId, values: { ref: "open" } })
      ).id;
      theirs = (
        await commenter
          .call()
          .rows.addComment({ tableId, rowId: left, body: "Mine, said early" })
      ).id;
      ownersOwn = (
        await owner
          .call()
          .rows.addComment({ tableId, rowId: left, body: "Two" })
      ).id;
      // The row leaves the commenter's rule: they no longer read it.
      await owner.call().rows.updateMany({
        tableId,
        updates: [{ rowId: left, values: { ref: "closed" } }],
      });
    });

    it("counts for the member only the rows their rule lets them read", async () => {
      const asked = { tableId, rowIds: [open, kept, left] };
      const mine = await commenter.call().rows.commentCounts(asked);
      expect(Object.keys(mine.counts)).toEqual([open]);
      const all = await owner.call().rows.commentCounts(asked);
      expect(all.counts[left]).toBe(2);
      expect(Object.keys(all.counts).sort()).toEqual([open, kept, left].sort());
    });

    it("does not let the member change their comment there, nor name anyone", async () => {
      const before = await notices();
      expect(
        await errorCode(
          commenter
            .call()
            .rows.updateComment({ commentId: theirs, body: naming("later") }),
        ),
      ).toBe("access_denied");
      expect(await bodyOf(theirs)).toMatchObject({ body: "Mine, said early" });
      expect(await notices()).toBe(before);
    });

    it("does not let the member delete their comment there", async () => {
      expect(
        await errorCode(
          commenter.call().rows.deleteComment({ commentId: theirs }),
        ),
      ).toBe("access_denied");
      expect(await bodyOf(theirs)).toMatchObject({ deletedAt: null });
    });

    it("lets the member change, name in, and delete their comment on a row they read", async () => {
      const own = (
        await commenter
          .call()
          .rows.addComment({ tableId, rowId: open, body: "Draft" })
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
        await errorCode(
          commenter.call().rows.deleteComment({ commentId: own }),
        ),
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
});
