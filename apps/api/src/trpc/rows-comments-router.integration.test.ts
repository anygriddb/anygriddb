/**
 * Comments on rows, through the real router on a migrated database: how
 * many each row holds, as the grid shows beside it, and a comment changed
 * by its author alone, which tells whoever it names anew.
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

describe("comments counted and changed", () => {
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
  const author = browser();
  const colleague = browser();
  const viewer = browser();
  const stranger = browser();
  let viewerId = "";
  let tableId = "";
  let otherTableId = "";
  let first = "";
  let second = "";
  let otherRow = "";

  const account = (who: string, displayName: string) => ({
    email: `${who}-${suffix}@example.org`,
    displayName,
    password: PASSWORD,
  });

  const thread = async (rowId: string) =>
    (await owner.call().rows.comments({ tableId, rowId })).comments;

  const mentionsOf = async (commentId: string) =>
    (
      await viewer.call().notifications.list({ limit: 50 })
    ).notifications.filter(
      (item) => item.kind === "mention" && item.commentId === commentId,
    ).length;

  beforeAll(async () => {
    const created = await createTestDatabase("rows_comments_router");
    db = created.db;
    close = created.close;
    await owner.signUpFirst(account("owner", "Olive Owner"));
    await enrollTotp(owner);
    const baseId = (await owner.call().catalog.createBase({ name: "Lab" })).id;
    const table = async (name: string) =>
      (
        await owner.call().catalog.createTable({
          baseId,
          name,
          columns: [{ name: "ref", label: "Ref", fieldType: "text" }],
        })
      ).id;
    tableId = await table("Samples");
    otherTableId = await table("Batches");
    const row = async (inTable: string, ref: string) =>
      (await owner.call().rows.insert({ tableId: inTable, values: { ref } }))
        .id;
    first = await row(tableId, "first");
    second = await row(tableId, "second");
    otherRow = await row(otherTableId, "elsewhere");
    for (const [page, who, name, role] of [
      [author, "author", "Ann Author", "commenter"],
      [colleague, "colleague", "Cole Colleague", "commenter"],
      [viewer, "viewer", "Vera Viewer", "viewer"],
    ] as const) {
      const userId = await signUpProved(page, db, account(who, name));
      await joinBase(db, { baseId, userId, role });
      if (page === viewer) viewerId = userId;
    }
    await signUpProved(stranger, db, account("stranger", "Sam Stranger"));
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("counts each row's comments, leaving out a deleted one and a row with none", async () => {
    for (const body of ["One", "Two"]) {
      await author.call().rows.addComment({ tableId, rowId: first, body });
    }
    const gone = await author
      .call()
      .rows.addComment({ tableId, rowId: second, body: "Withdrawn" });
    await author.call().rows.deleteComment({ commentId: gone.id });
    await owner
      .call()
      .rows.addComment({ tableId: otherTableId, rowId: otherRow, body: "Hi" });
    const counted = await viewer
      .call()
      .rows.commentCounts({ tableId, rowIds: [first, second] });
    expect(counted).toEqual({ counts: { [first]: 2 } });
    // A row of another table is counted on its own table only.
    expect(
      await viewer.call().rows.commentCounts({ tableId, rowIds: [otherRow] }),
    ).toEqual({ counts: {} });
    expect(
      await viewer
        .call()
        .rows.commentCounts({ tableId: otherTableId, rowIds: [otherRow] }),
    ).toEqual({ counts: { [otherRow]: 1 } });
  });

  it("counts nothing for someone who does not read the table", async () => {
    expect(
      await errorCode(
        stranger.call().rows.commentCounts({ tableId, rowIds: [first] }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        browser()
          .call()
          .rows.commentCounts({ tableId, rowIds: [first] }),
      ),
    ).toBe("UNAUTHORIZED");
  });

  it("lets a comment's author change what it says", async () => {
    const made = await author
      .call()
      .rows.addComment({ tableId, rowId: second, body: "Label is wrong" });
    expect(
      (await thread(second)).find((item) => item.id === made.id)?.updatedAt,
    ).toBeNull();
    expect(
      await author
        .call()
        .rows.updateComment({ commentId: made.id, body: "Label fixed" }),
    ).toEqual({ ok: true });
    const changed = (await thread(second)).find((item) => item.id === made.id);
    expect(changed?.body).toBe("Label fixed");
    expect(changed?.updatedAt).toEqual(expect.any(String));
  });

  it("tells someone a change names anew, and not again those named before", async () => {
    const made = await author
      .call()
      .rows.addComment({ tableId, rowId: first, body: "Who checks this?" });
    const named = `@[Vera Viewer](${viewerId})`;
    await author
      .call()
      .rows.updateComment({ commentId: made.id, body: `${named} checks this` });
    expect(await mentionsOf(made.id)).toBe(1);
    await author.call().rows.updateComment({
      commentId: made.id,
      body: `${named} checks this, today`,
    });
    expect(await mentionsOf(made.id)).toBe(1);
  });

  it("changes no one else's comment, the base's owner's included", async () => {
    const made = await author
      .call()
      .rows.addComment({ tableId, rowId: first, body: "Mine to say" });
    const change = { commentId: made.id, body: "Not theirs to say" };
    expect(await errorCode(colleague.call().rows.updateComment(change))).toBe(
      "access_denied",
    );
    expect(await errorCode(owner.call().rows.updateComment(change))).toBe(
      "access_denied",
    );
    // Who may not comment at all, and who holds no role in the base.
    expect(await errorCode(viewer.call().rows.updateComment(change))).toBe(
      "access_denied",
    );
    expect(await errorCode(stranger.call().rows.updateComment(change))).toBe(
      "no_row",
    );
    expect(
      await errorCode(
        author.call().rows.updateComment({
          commentId: "00000000-0000-4000-8000-000000000003",
          body: "Nothing there",
        }),
      ),
    ).toBe("no_row");
    expect(
      (await thread(first)).find((item) => item.id === made.id)?.body,
    ).toBe("Mine to say");
  });

  it("changes no comment once deleted", async () => {
    const made = await author
      .call()
      .rows.addComment({ tableId, rowId: second, body: "Soon gone" });
    await author.call().rows.deleteComment({ commentId: made.id });
    expect(
      await errorCode(
        author
          .call()
          .rows.updateComment({ commentId: made.id, body: "Back again" }),
      ),
    ).toBe("access_denied");
    const kept = (await thread(second)).find((item) => item.id === made.id);
    expect(kept).toMatchObject({ deleted: true, body: "" });
  });
});
