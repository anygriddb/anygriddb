/**
 * A review of who has access from Administration (ADR 0150), through the
 * real router on a migrated database: started on what it covers, read,
 * answered line by line, closed, and taken out as the evidence. Whoever
 * gives access starts and answers it; an auditor reads it and takes it
 * out; support, an account manager and a person outside Administration
 * are refused.
 */
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminBench } from "./admin-bench.test-helpers.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const NOWHERE = "00000000-0000-4000-8000-00000000abcd";
const DAY = 86_400_000;
const inDays = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString();

describe("a review of who has access, from Administration", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  let owner: TestBrowser;
  let auditor: TestBrowser;
  let support: TestBrowser;
  let manager: TestBrowser;
  const ids = {
    admin: "",
    owner: "",
    nina: "",
    tom: "",
    auditor: "",
    support: "",
    manager: "",
  };
  let baseId = "";
  let reviewId = "";
  const { browser, account, start } = adminBench("admin_reviews", PASSWORD);

  /** The line of the review that copied someone's role, at a scope. */
  const lineOf = async (
    userId: string,
    scope: "base" | "instance",
    review = reviewId,
  ) => {
    const { lines } = await admin
      .call()
      .admin.reviews.lines({ reviewId: review, show: "all" });
    const line = lines.find(
      (item) => item.userId === userId && item.scope === scope,
    );
    if (!line) throw new Error("no such line");
    return line;
  };

  beforeAll(async () => {
    const bench = await start();
    ({ db, close, admin } = bench);
    ids.admin = bench.adminId;
    owner = browser();
    ids.owner = await signUpProved(owner, db, {
      ...account("owner"),
      displayName: "Olive Owner",
    });
    await enrollTotp(owner);
    baseId = (await owner.call().catalog.createBase({ name: "Ward" })).id;
    ids.nina = await signUpProved(browser(), db, account("nina"));
    await joinBase(db, { baseId, userId: ids.nina, role: "editor" });
    ids.tom = await signUpProved(browser(), db, account("tom"));
    await joinBase(db, { baseId, userId: ids.tom, role: "viewer" });
    await admin.call().admin.setBaseRole({
      userId: ids.admin,
      baseId,
      role: "viewer",
      reason: "Quarterly check of the ward",
    });

    auditor = browser();
    ids.auditor = await signUpProved(auditor, db, account("auditor"));
    await enrollTotp(auditor);
    await admin.call().admin.setAuditor({ userId: ids.auditor, auditor: true });
    support = browser();
    ids.support = await signUpProved(support, db, account("support"));
    await enrollTotp(support);
    await admin.call().admin.setSupport({ userId: ids.support, support: true });
    await support.call().admin.stepUp({ password: PASSWORD });
    manager = browser();
    ids.manager = await signUpProved(manager, db, account("manager"));
    await enrollTotp(manager);
    await admin.call().admin.setInstanceRole({
      userId: ids.manager,
      role: "account_manager",
      granted: true,
    });
    await manager.call().admin.stepUp({ password: PASSWORD });
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("starts a review whose lines are the roles held now, the administrators' own role of Administration left out", async () => {
    const started = await admin.call().admin.reviews.start({
      name: "Ward, fourth quarter",
      dueAt: inDays(10),
      baseIds: [baseId],
      administration: true,
    });
    reviewId = started.id;
    expect(started.lines).toBe(7);
    const { lines, next } = await admin
      .call()
      .admin.reviews.lines({ reviewId, show: "all" });
    expect(next).toBeNull();
    expect(
      lines
        .map((line) => [
          line.userId,
          line.scope,
          line.role ?? line.instanceRole,
          line.own,
        ])
        .sort((left, right) => String(left).localeCompare(String(right))),
    ).toEqual(
      [
        [ids.owner, "base", "owner", false],
        [ids.nina, "base", "editor", false],
        [ids.tom, "base", "viewer", false],
        [ids.admin, "base", "viewer", true],
        [ids.auditor, "instance", "auditor", false],
        [ids.support, "instance", "support", false],
        [ids.manager, "instance", "account_manager", false],
      ].sort((left, right) => String(left).localeCompare(String(right))),
    );
    expect(
      lines.every((line) => line.now === "same" && line.answer === null),
    ).toBe(true);

    const summary = {
      id: reviewId,
      name: "Ward, fourth quarter",
      administration: true,
      bases: 1,
      startedBy: "admin",
      closedAt: null,
      lines: 7,
      kept: 0,
      removed: 0,
      toAnswer: 7,
    };
    expect(await admin.call().admin.reviews.list()).toMatchObject({
      reviews: [summary],
    });
    const page = await admin.call().admin.reviews.get({ reviewId });
    expect(page).toMatchObject(summary);
    // The base's owner is told there are lines of theirs to answer.
    const told = await owner.call().notifications.list({});
    expect(
      told.notifications.filter((item) => item.kind === "access_review"),
    ).toMatchObject([
      { data: { reviewId, review: "Ward, fourth quarter", to: "manager" } },
    ]);
    // The auditor reads the same pages, their own line marked as theirs.
    expect(await auditor.call().admin.reviews.get({ reviewId })).toEqual(page);
    const read = await auditor
      .call()
      .admin.reviews.lines({ reviewId, show: "all" });
    expect(read.lines.map((line) => line.id)).toEqual(
      lines.map((line) => line.id),
    );
    expect(
      read.lines.filter((line) => line.own).map((line) => line.userId),
    ).toEqual([ids.auditor]);
  });

  it("reads the lines a page at a time, in the order of their bases", async () => {
    const first = await admin
      .call()
      .admin.reviews.lines({ reviewId, show: "all", limit: 4 });
    expect(first.lines).toHaveLength(4);
    expect(first.lines.every((line) => line.base === "Ward")).toBe(true);
    expect(first.next).toEqual(expect.any(Number));
    const rest = await admin.call().admin.reviews.lines({
      reviewId,
      show: "all",
      limit: 4,
      after: first.next ?? 0,
    });
    expect(rest.next).toBeNull();
    expect(rest.lines.map((line) => line.scope)).toEqual([
      "instance",
      "instance",
      "instance",
    ]);
  });

  it("refuses a review that ends in the past or covers a base that is not there, and keeps nothing of it", async () => {
    const input = {
      name: "Refused",
      dueAt: inDays(10),
      baseIds: [baseId],
      administration: false,
    };
    expect(
      await errorCode(
        admin.call().admin.reviews.start({ ...input, dueAt: inDays(-1) }),
      ),
    ).toBe("end_in_past");
    expect(
      await errorCode(
        admin
          .call()
          .admin.reviews.start({ ...input, baseIds: [baseId, NOWHERE] }),
      ),
    ).toBe("unknown_base");
    for (const page of [auditor, manager, support, owner]) {
      expect(await errorCode(page.call().admin.reviews.start(input))).toBe(
        "access_denied",
      );
    }
    expect(
      (await admin.call().admin.reviews.list()).reviews.map(
        (review) => review.id,
      ),
    ).toEqual([reviewId]);
  });

  it("is read by nobody who may not oversee access", async () => {
    for (const page of [support, manager, owner]) {
      const api = page.call().admin.reviews;
      expect(await errorCode(api.list())).toBe("access_denied");
      expect(await errorCode(api.get({ reviewId }))).toBe("access_denied");
      expect(await errorCode(api.lines({ reviewId }))).toBe("access_denied");
    }
    expect(
      await errorCode(admin.call().admin.reviews.get({ reviewId: NOWHERE })),
    ).toBe("no_row");
  });

  it("keeps a line and removes another, the role removed from the base on the change trail under the review's name", async () => {
    const nina = await lineOf(ids.nina, "base");
    const tom = await lineOf(ids.tom, "base");
    await admin.call().admin.reviews.answer({
      lineId: nina.id,
      answer: "keep",
      note: "Still on the ward",
    });
    await admin
      .call()
      .admin.reviews.answer({ lineId: tom.id, answer: "remove" });

    const members = await owner.call().catalog.members({ baseId });
    const held = members.map((member) => member.userId);
    expect(held).toContain(ids.nina);
    expect(held).not.toContain(ids.tom);
    const trail = await db
      .selectFrom("auditEvents")
      .select(["userId", "oldValue", "newValue"])
      .where("catalogTable", "=", "attributions")
      .where("reason", "=", "Access review: Ward, fourth quarter")
      .execute();
    expect(trail).toMatchObject([
      { userId: ids.admin, oldValue: { user_id: ids.tom }, newValue: null },
    ]);

    const { lines } = await admin
      .call()
      .admin.reviews.lines({ reviewId, show: "answered" });
    expect(
      lines
        .map((line) => [line.userId, line.answer, line.answeredBy, line.note])
        .sort((left, right) => String(left).localeCompare(String(right))),
    ).toEqual(
      [
        [ids.nina, "keep", "admin", "Still on the ward"],
        [ids.tom, "remove", "admin", null],
      ].sort((left, right) => String(left).localeCompare(String(right))),
    );
    expect(await admin.call().admin.reviews.get({ reviewId })).toMatchObject({
      kept: 1,
      removed: 1,
      toAnswer: 5,
    });
    const left = await admin.call().admin.reviews.lines({ reviewId });
    expect(left.lines.map((line) => line.userId)).not.toContain(ids.nina);
    expect(left.lines).toHaveLength(5);
  });

  it("refuses an answer for one's own role, for a role already removed, or for a line that is not there", async () => {
    const own = await lineOf(ids.admin, "base");
    expect(
      await errorCode(
        admin.call().admin.reviews.answer({ lineId: own.id, answer: "keep" }),
      ),
    ).toBe("review_own_role");
    const tom = await lineOf(ids.tom, "base");
    expect(
      await errorCode(
        admin.call().admin.reviews.answer({ lineId: tom.id, answer: "keep" }),
      ),
    ).toBe("review_line_changed");
    expect(
      await errorCode(
        admin.call().admin.reviews.answer({ lineId: NOWHERE, answer: "keep" }),
      ),
    ).toBe("no_row");
    const supportLine = await lineOf(ids.support, "instance");
    for (const page of [auditor, manager, owner]) {
      expect(
        await errorCode(
          page
            .call()
            .admin.reviews.answer({ lineId: supportLine.id, answer: "remove" }),
        ),
      ).toBe("access_denied");
    }
    expect((await lineOf(ids.support, "instance")).answer).toBeNull();
  });

  it("takes the review out as CSV, the evidence, and writes the export to the change trail", async () => {
    const { csv } = await admin.call().admin.reviews.export({ reviewId });
    const [header, ...rows] = csv.trimEnd().split("\r\n");
    expect(header).toBe(
      "review,base,table,email,displayName,group,role,endsAt,now,answer,answeredBy,answeredAt,note",
    );
    expect(rows).toHaveLength(7);
    const tomRow = rows.find((row) => row.includes(account("tom").email));
    expect(tomRow).toMatch(
      new RegExp(
        `^"Ward, fourth quarter",Ward,,${account("tom").email},tom,,viewer,,gone,remove,${account("admin").email},`,
        "u",
      ),
    );
    expect(rows.find((row) => row.includes(account("nina").email))).toMatch(
      /,editor,,same,keep,.*,Still on the ward$/u,
    );
    // The auditor takes it out too, and support may not.
    expect(await auditor.call().admin.reviews.export({ reviewId })).toEqual({
      csv,
    });
    for (const page of [support, owner]) {
      expect(
        await errorCode(page.call().admin.reviews.export({ reviewId })),
      ).toBe("access_denied");
    }
    expect(
      await errorCode(admin.call().admin.reviews.export({ reviewId: NOWHERE })),
    ).toBe("no_row");
    const exports = await db
      .selectFrom("auditEvents")
      .select(["userId", "newValue"])
      .where("action", "=", "export")
      .orderBy("occurredAt")
      .execute();
    expect(exports).toEqual([
      {
        userId: ids.admin,
        newValue: { kind: "access_review", format: "csv" },
      },
      {
        userId: ids.auditor,
        newValue: { kind: "access_review", format: "csv" },
      },
    ]);
  });

  it("is closed by whoever gives access alone", async () => {
    for (const page of [auditor, manager, owner]) {
      expect(
        await errorCode(page.call().admin.reviews.close({ reviewId })),
      ).toBe("access_denied");
    }
    expect((await admin.call().admin.reviews.get({ reviewId })).closedAt).toBe(
      null,
    );
  });

  it("closes a review: no answer after, and each line keeps where its role stood then", async () => {
    await admin.call().admin.reviews.close({ reviewId });
    expect(await admin.call().admin.reviews.get({ reviewId })).toMatchObject({
      closedAt: expect.any(String),
      closedBy: "admin",
    });
    // A role changed after the close leaves the evidence as it was.
    await admin.call().admin.setBaseRole({
      userId: ids.nina,
      baseId,
      role: "viewer",
    });
    expect((await lineOf(ids.nina, "base")).now).toBe("same");
    const supportLine = await lineOf(ids.support, "instance");
    expect(
      await errorCode(
        admin
          .call()
          .admin.reviews.answer({ lineId: supportLine.id, answer: "keep" }),
      ),
    ).toBe("review_closed");
    expect(
      await errorCode(admin.call().admin.reviews.close({ reviewId })),
    ).toBe("review_closed");
    expect(
      await errorCode(admin.call().admin.reviews.close({ reviewId: NOWHERE })),
    ).toBe("no_row");
  });
});
