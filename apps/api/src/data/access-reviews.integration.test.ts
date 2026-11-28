/**
 * A review of who has access (ADR 0150), on a migrated database: its lines
 * are the roles held when it starts; each is answered by whoever could
 * change the role, never by its holder; removing takes the role away on
 * the trails; a role changed since asks nothing; a closed review takes no
 * answer; whoever has lines to answer is told, and again before the end.
 */
import { randomBytes } from "node:crypto";
import { AppError } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setInstanceAttribution } from "../auth/instance-roles.js";
import { keyRing } from "../auth/key-ring.js";
import { fakeSmtp, mailText } from "../mail.test-helpers.js";
import { createLocalGroup, setGroupRole } from "../scim/groups.js";
import { createTestDatabase } from "../test-database.js";
import { remindReviews, tellReviewStarted } from "./access-review-notices.js";
import {
  answerLine,
  closeReview,
  findLine,
  lineGiven,
  mayAnswerAsManager,
  readLines,
  readManagedReview,
  reviewCsv,
  reviewsToAnswer,
  startReview,
} from "./access-reviews.js";
import { attributionsOfOne } from "./attributions.js";
import { withAudit } from "./audit-context.js";
import { eraseAccount } from "./erasure.js";
import { createMadeRole } from "./made-roles.js";
import { setMemberRole } from "./members.js";
import { insertBase, insertTable } from "./schema-ops.js";
import { setTableRole } from "./sharing.js";
import { trashBase } from "./trash.js";

const suffix = randomBytes(6).toString("hex");
const DAY = 86_400_000;
const inDays = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString();

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
}

describe("a review of who has access", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let smtp: Awaited<ReturnType<typeof fakeSmtp>>;
  const ids = {
    owner: "",
    nina: "",
    rita: "",
    lola: "",
    gil: "",
    tom: "",
    ada: "",
    bob: "",
    audrey: "",
  };
  const bases = { ward: "", lab: "", old: "" };
  let tableId = "";
  let groupId = "";
  let reviewId = "";
  const at = (name: string) => `${name}-${suffix}@example.org`;
  const deps = () => ({
    db,
    bus: { publish: async () => undefined },
    smtp: {
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: smtp.port,
      SMTP_FROM: "grid@example.org",
    },
    webOrigin: "https://grid.example.org/",
    log: () => undefined,
    keys: keyRing(randomBytes(32)),
  });
  const actor = async (who: keyof typeof ids) => ({
    id: ids[who],
    bindings: await attributionsOfOne(db, ids[who]),
  });
  /** The line of a review that copied someone's role on a base. */
  const lineOf = async (
    review: string,
    who: keyof typeof ids,
    baseId: string | null,
  ) => {
    const row = await db
      .selectFrom("accessReviewLines")
      .select("id")
      .where("reviewId", "=", review)
      .where("userId", "=", ids[who])
      .where((eb) =>
        baseId === null ? eb("baseId", "is", null) : eb("baseId", "=", baseId),
      )
      .executeTakeFirstOrThrow();
    const line = await findLine(db, row.id);
    if (!line) throw new Error("no line");
    return line;
  };
  const answer = async (
    who: keyof typeof ids,
    line: Awaited<ReturnType<typeof lineOf>>,
    given: "keep" | "remove",
    note?: string,
  ) =>
    code(
      answerLine(db, ids[who], line, {
        lineId: line.id,
        answer: given,
        ...(note ? { note } : {}),
      }),
    );
  const held = (attributionId: string) =>
    db
      .selectFrom("attributions")
      .select("id")
      .where("id", "=", attributionId)
      .executeTakeFirst();
  const bell = (who: keyof typeof ids) =>
    db
      .selectFrom("notifications")
      .select("data")
      .where("userId", "=", ids[who])
      .where("kind", "=", "access_review")
      .orderBy("createdAt", "asc")
      .execute()
      .then((rows) => rows.map((row) => row.data));

  beforeAll(async () => {
    const created = await createTestDatabase("access_reviews");
    db = created.db;
    close = created.close;
    smtp = await fakeSmtp();
    for (const name of Object.keys(ids) as Array<keyof typeof ids>) {
      ids[name] = (
        await db
          .insertInto("users")
          .values({ email: at(name), displayName: name })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    }
    bases.ward = (await insertBase(db, ids.owner, { name: "Ward" })).id;
    bases.lab = (await insertBase(db, ids.owner, { name: "Lab" })).id;
    bases.old = (await insertBase(db, ids.owner, { name: "Old" })).id;
    tableId = (
      await insertTable(db, ids.owner, {
        baseId: bases.ward,
        name: "Patients",
        columns: [{ name: "name", label: "Name", fieldType: "text" }],
      })
    ).id;
    const give = (who: keyof typeof ids, baseId: string, role: "viewer") =>
      setMemberRole(db, ids.owner, { baseId, userId: ids[who], role });
    await give("nina", bases.ward, "viewer");
    await setMemberRole(db, ids.owner, {
      baseId: bases.ward,
      userId: ids.rita,
      role: "reader",
    });
    // Lola manages the members with less than a viewer holds.
    const lead = await createMadeRole(db, ids.owner, {
      name: `Lead ${suffix}`,
      permissions: [
        "rows.read",
        "rows.comment",
        "api.access",
        "members.manage",
      ],
    });
    await setMemberRole(db, ids.owner, {
      baseId: bases.ward,
      userId: ids.lola,
      role: lead,
    });
    await setTableRole(
      db,
      ids.owner,
      { id: tableId, baseId: bases.ward },
      { userId: ids.gil },
      "editor",
    );
    groupId = (
      await createLocalGroup(db, ids.owner, {
        displayName: "Night",
        description: null,
      })
    ).id;
    await setGroupRole(db, ids.owner, {
      baseId: bases.ward,
      groupId,
      role: "viewer",
    });
    await give("tom", bases.lab, "viewer");
    await give("tom", bases.old, "viewer");
    await trashBase(db, ids.owner, bases.old);
    await withAudit(db, { userId: ids.ada, source: "test" }, async (tx) => {
      for (const admin of ["ada", "bob"] as const) {
        await setInstanceAttribution(tx, {
          userId: ids[admin],
          role: "administrator",
          held: true,
        });
      }
      await setInstanceAttribution(tx, {
        userId: ids.audrey,
        role: "auditor",
        held: true,
        givenBy: ids.ada,
      });
    });
  }, 120_000);

  afterAll(async () => {
    await smtp.close();
    await close?.();
  });

  it("copies the roles it covers, and refuses a review of nothing to come", async () => {
    const started = await startReview(db, ids.ada, {
      name: "Q4",
      dueAt: inDays(30),
      baseIds: null,
      administration: true,
    });
    reviewId = started.id;
    // Ward: the owner, nina, rita, lola, the group, gil on a table; Lab:
    // the owner and tom; the auditor. Not the administrators, not a base
    // in the trash.
    expect(started.lines).toBe(9);
    const all = await readLines(
      db,
      { reviewId, show: "all", limit: 100 },
      ids.ada,
    );
    expect(all.next).toBeNull();
    expect(
      all.lines.map((line) => [
        line.base,
        line.table,
        line.person ?? line.group,
        line.role ?? line.madeRole ?? line.instanceRole,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["Ward", null, "owner", "owner"],
        ["Ward", null, "nina", "viewer"],
        ["Ward", null, "Night", "viewer"],
        ["Ward", null, "lola", `Lead ${suffix}`],
        ["Ward", "Patients", "gil", "editor"],
        ["Lab", null, "tom", "viewer"],
        [null, null, "audrey", "auditor"],
      ]),
    );
    expect(all.lines.at(-1)?.instanceRole).toBe("auditor");
    expect(all.lines.every((line) => line.now === "same")).toBe(true);
    // Lab alone, without the roles of Administration.
    expect(
      (
        await startReview(db, ids.ada, {
          name: "Lab only",
          dueAt: inDays(30),
          baseIds: [bases.lab],
          administration: false,
        })
      ).lines,
    ).toBe(2);
    expect(
      await code(
        startReview(db, ids.ada, {
          name: "Past",
          dueAt: inDays(-1),
          baseIds: null,
          administration: true,
        }),
      ),
    ).toBe("end_in_past");
    expect(
      await code(
        startReview(db, ids.ada, {
          name: "Trashed",
          dueAt: inDays(3),
          baseIds: [bases.old],
          administration: false,
        }),
      ),
    ).toBe("unknown_base");
    await db
      .deleteFrom("accessReviews")
      .where("name", "=", "Lab only")
      .execute();
  });

  it("asks each line of whoever could change it, never of its holder", async () => {
    const owner = await reviewsToAnswer(db, await actor("owner"));
    // Everyone's but the owner's own: five on Ward, tom on Lab.
    expect(owner).toEqual([
      expect.objectContaining({ id: reviewId, name: "Q4", toAnswer: 6 }),
    ]);
    // Lola may give a reader's role, not a viewer's nor an editor's.
    const lola = await readManagedReview(db, await actor("lola"), {
      reviewId,
      show: "to_answer",
      limit: 100,
    });
    expect(lola.lines.map((line) => line.person)).toEqual(["rita"]);
    expect(lola.toAnswer).toBe(1);
    // Nina manages nothing: the review is not hers to read.
    expect(
      await code(
        readManagedReview(db, await actor("nina"), {
          reviewId,
          show: "all",
          limit: 100,
        }),
      ),
    ).toBe("access_denied");
    const own = await lineOf(reviewId, "owner", bases.ward);
    const ownerBindings = await attributionsOfOne(db, ids.owner);
    expect(mayAnswerAsManager(ownerBindings, own, ids.owner)).toBe(false);
    const tom = await lineOf(reviewId, "tom", bases.lab);
    expect(mayAnswerAsManager(ownerBindings, tom, ids.owner)).toBe(true);
    expect(
      mayAnswerAsManager(
        await attributionsOfOne(db, ids.lola),
        await lineOf(reviewId, "nina", bases.ward),
        ids.lola,
      ),
    ).toBe(false);
    expect(lineGiven(own)).toBe("owner");
    expect(await answer("owner", own, "keep")).toBe("review_own_role");
  });

  it("keeps a role, and removes one as its own page would", async () => {
    const nina = await lineOf(reviewId, "nina", bases.ward);
    expect(await answer("owner", nina, "keep", "Night shift")).toBe("ok");
    const kept = await db
      .selectFrom("accessReviewLines")
      .select(["answer", "answeredBy", "note"])
      .where("id", "=", nina.id)
      .executeTakeFirstOrThrow();
    expect(kept).toEqual({
      answer: "keep",
      answeredBy: ids.owner,
      note: "Night shift",
    });
    expect(await held(nina.attributionId)).toBeDefined();
    const tom = await lineOf(reviewId, "tom", bases.lab);
    expect(await answer("owner", tom, "remove", "Left the lab")).toBe("ok");
    expect(await held(tom.attributionId)).toBeUndefined();
    // On the change trail under the reviewer's name, the review its reason.
    const trail = await db
      .selectFrom("auditEvents")
      .select(["source", "userId", "action"])
      .where("reason", "=", "Access review: Q4")
      .execute();
    expect(trail).toContainEqual(
      expect.objectContaining({ source: "review", userId: ids.owner }),
    );
    // A role removed is gone: nothing more to answer.
    expect(await answer("owner", tom, "keep")).toBe("review_line_changed");
    // A role kept may still be removed while the review is open.
    expect(
      await answer(
        "owner",
        await lineOf(reviewId, "nina", bases.ward),
        "remove",
      ),
    ).toBe("ok");
    expect(await held(nina.attributionId)).toBeUndefined();
    expect((await reviewsToAnswer(db, await actor("owner")))[0]?.toAnswer).toBe(
      4,
    );
  });

  it("says a role changed since, and asks nothing of it", async () => {
    await setMemberRole(db, ids.owner, {
      baseId: bases.ward,
      userId: ids.rita,
      role: "commenter",
    });
    const rita = await lineOf(reviewId, "rita", bases.ward);
    expect(rita.roleNow).toBe("changed");
    expect(await answer("owner", rita, "keep")).toBe("review_line_changed");
    // Lola had rita's line only: it is answered by nobody now.
    expect(await reviewsToAnswer(db, await actor("lola"))).toEqual([]);
  });

  it("asks nobody to answer for a group's role they are in", async () => {
    const before = (await reviewsToAnswer(db, await actor("owner")))[0]
      ?.toAnswer;
    await withAudit(db, { userId: ids.ada, source: "test" }, (tx) =>
      tx
        .insertInto("groupMembers")
        .values({ groupId, userId: ids.owner })
        .execute(),
    );
    expect((await reviewsToAnswer(db, await actor("owner")))[0]?.toAnswer).toBe(
      (before ?? 0) - 1,
    );
    const night = await findLine(
      db,
      (
        await db
          .selectFrom("accessReviewLines")
          .select("id")
          .where("reviewId", "=", reviewId)
          .where("groupId", "=", groupId)
          .executeTakeFirstOrThrow()
      ).id,
    );
    if (!night) throw new Error("no line");
    expect(await answer("owner", night, "keep")).toBe("review_own_role");
    const listed = await readLines(
      db,
      { reviewId, show: "all", limit: 100 },
      ids.owner,
    );
    expect(listed.lines.find((line) => line.group === "Night")?.own).toBe(true);
    await withAudit(db, { userId: ids.ada, source: "test" }, (tx) =>
      tx
        .deleteFrom("groupMembers")
        .where("groupId", "=", groupId)
        .where("userId", "=", ids.owner)
        .execute(),
    );
  });

  it("keeps a base's owner, and removes a role of Administration on both trails", async () => {
    const owner = await lineOf(reviewId, "owner", bases.ward);
    expect(await answer("ada", owner, "remove")).toBe("invalid_owner");
    expect(await held(owner.attributionId)).toBeDefined();
    const auditor = await lineOf(reviewId, "audrey", null);
    expect(await answer("ada", auditor, "remove")).toBe("ok");
    expect(await held(auditor.attributionId)).toBeUndefined();
    expect(
      await db
        .selectFrom("authEvents")
        .select(["actorId", "detail"])
        .where("userId", "=", ids.audrey)
        .where("action", "=", "account_updated")
        .execute(),
    ).toContainEqual({ actorId: ids.ada, detail: "auditor_revoked" });
  });

  it("tells whoever has lines to answer, and again before its last day", async () => {
    const soon = await startReview(db, ids.ada, {
      name: "Ward soon",
      dueAt: inDays(5),
      baseIds: [bases.ward],
      administration: false,
    });
    await tellReviewStarted(
      deps(),
      { id: soon.id, name: "Ward soon", dueAt: new Date(inDays(5)) },
      ids.ada,
    );
    // The owner answers on the review's page; the other administrator in
    // Administration; whoever started it is not told.
    expect(await bell("owner")).toEqual([
      expect.objectContaining({
        reviewId: soon.id,
        review: "Ward soon",
        to: "manager",
        when: "started",
        count: "4",
      }),
    ]);
    expect(await bell("bob")).toEqual([
      expect.objectContaining({ to: "administrator", count: "5" }),
    ]);
    expect(await bell("ada")).toEqual([]);
    const mail = mailText(await smtp.next(at("owner")));
    expect(mail).toContain(
      '4 roles to review for the access review "Ward soon"',
    );
    expect(mail).toContain(`https://grid.example.org/reviews/${soon.id}`);
    // Not yet within three days of its end; then told again once.
    expect(await remindReviews(deps())).toBe(0);
    const later = new Date(Date.now() + 3 * DAY);
    expect(await remindReviews(deps(), later)).toBe(1);
    expect(await remindReviews(deps(), later)).toBe(0);
    expect(await bell("owner")).toContainEqual(
      expect.objectContaining({ reviewId: soon.id, when: "reminder" }),
    );
    // A review whose last day is that near: its start is its reminder.
    const near = await startReview(db, ids.ada, {
      name: "Ward tomorrow",
      dueAt: inDays(1),
      baseIds: [bases.ward],
      administration: false,
    });
    expect(await remindReviews(deps())).toBe(0);
    await db.deleteFrom("accessReviews").where("id", "=", near.id).execute();
  });

  it("closes, keeps the evidence, and takes no answer after", async () => {
    await closeReview(db, ids.ada, reviewId);
    // Where each role stood at the close stays: gil's role, unanswered,
    // taken away after the close, is still "not reviewed".
    await setTableRole(
      db,
      ids.owner,
      { id: tableId, baseId: bases.ward },
      { userId: ids.gil },
      null,
    );
    const gil = await lineOf(reviewId, "gil", bases.ward);
    expect(await answer("owner", gil, "keep")).toBe("review_closed");
    expect(await code(closeReview(db, ids.ada, reviewId))).toBe(
      "review_closed",
    );
    expect(
      (await reviewsToAnswer(db, await actor("owner"))).map((r) => r.name),
    ).toEqual(["Ward soon"]);
    const csv = await reviewCsv(db, reviewId);
    const [header, ...rows] = csv.trim().split("\r\n");
    expect(header).toBe(
      "review,base,table,email,displayName,group,role,endsAt,now,answer,answeredBy,answeredAt,note",
    );
    expect(rows).toHaveLength(9);
    expect(rows.find((row) => row.includes(at("tom")))).toMatch(
      new RegExp(
        `^Q4,Lab,,${at("tom")},tom,,viewer,,gone,remove,${at("owner")},[^,]+,Left the lab$`,
      ),
    );
    expect(rows.find((row) => row.includes(at("gil")))).toContain(
      ",editor,,same,,,,",
    );
  });

  it("leaves an erased person's line without their name", async () => {
    await eraseAccount(db, ids.tom);
    const lines = await readLines(
      db,
      { reviewId, show: "answered", limit: 100 },
      ids.ada,
    );
    const removed = lines.lines.find((line) => line.base === "Lab");
    expect(removed).toEqual(
      expect.objectContaining({
        userId: null,
        person: null,
        email: null,
        answer: "remove",
        role: "viewer",
      }),
    );
  });
});
