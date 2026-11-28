/**
 * A review of who has access (ADR 0150): an administrator starts it, and
 * its lines are the roles held then, copied with what names them. Whoever
 * could change a role keeps it or removes it; the review keeps who
 * answered each line and when, the evidence an auditor asks for.
 */
import {
  AppError,
  type AnswerReviewLineInput,
  type Binding,
  ceilingOf,
  effectiveTableRole,
  type Given,
  type Grant,
  mayGive,
  type MadeRole,
  type ReviewLinesInput,
  type Role,
  roleFor,
  roleGrants,
  ROLES,
  type StartReviewInput,
} from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { csvField } from "../admin-control.js";
import { recordAuthEvent } from "../auth/auth-events.js";
import { isAdminOf } from "../auth/instance-roles.js";
import { sqlArray } from "../auth/delegated.js";
import { withAudit } from "./audit-context.js";
import { ERASED_USER_ID } from "./erasure.js";
import { givenOf } from "./made-roles.js";
import { lockedOwners, ownerIds } from "./members.js";

/** What a line of a review says of the role it copied. */
type LineScope = "base" | "table" | "instance";

/** Where the role stands now: as reviewed, changed since, or gone. */
type RoleNow = "same" | "changed" | "gone";

/**
 * The lines of a review, with the role they copied as it stands now and
 * who they name. `l` is the line, `a` the role, `r` its review.
 */
function linesQuery(db: Pick<Database, "selectFrom">) {
  return db
    .selectFrom("accessReviewLines as l")
    .innerJoin("accessReviews as r", "r.id", "l.reviewId")
    .leftJoin("attributions as a", "a.id", "l.attributionId")
    .leftJoin("madeRoles as m", "m.id", "l.madeRoleId")
    .leftJoin("users as u", "u.id", "l.userId")
    .leftJoin("users as by", "by.id", "l.answeredBy")
    .leftJoin("bases as b", "b.id", "l.baseId")
    .leftJoin("dataTables as t", "t.id", "l.tableId");
}

type Lines = ReturnType<typeof linesQuery>;
type LinesEb = Lines extends { where: (f: infer F) => unknown }
  ? F extends (eb: infer E) => unknown
    ? E
    : never
  : never;

/** How long before its last day a review is told again: three days. */
export const REMINDER_LEAD_MS = 3 * 86_400_000;

/**
 * The role a line copied, as it stands now (`l` the line, `a` its role):
 * as it was reviewed; changed since, when it gives something else, or
 * when its holder holds another role there now (a role changed is given
 * anew); or gone.
 */
const roleLiveSql = sql<RoleNow>`case
  when a.id is not null and (a.ends_at is null or a.ends_at > now()) then
    case when a.role::text is distinct from l.role
      or a.made_role_id is distinct from l.made_role_id
      or a.instance_role is distinct from l.instance_role
    then 'changed' else 'same' end
  when exists (
    select 1 from attributions c
    where c.scope::text = l.scope
      and c.scope_id is not distinct from (case l.scope
        when 'base' then l.base_id when 'table' then l.table_id end)
      and c.user_id is not distinct from l.user_id
      and c.group_id is not distinct from l.group_id
      and (l.user_id is not null or l.group_id is not null)
      and (l.scope <> 'instance' or c.instance_role = l.instance_role)
      and (c.ends_at is null or c.ends_at > now())
  ) then 'changed'
  else 'gone' end`;

/**
 * Where the role a line copied stands: as it stood when the review closed,
 * which the evidence keeps; as it stands now while the review is open.
 */
const roleNowSql = sql<RoleNow>`coalesce(l.now_at_close, ${roleLiveSql})`;

/**
 * A line about the reader's own access: their role, or a role of a group
 * they are in. Nobody answers for it (ADR 0150, 3).
 */
function ownLineSql(readerId: string | null) {
  return readerId === null
    ? sql<boolean>`false`
    : sql<boolean>`(l.user_id is not distinct from ${readerId}::uuid or exists (
        select 1 from group_members gm
        where gm.group_id = l.group_id and gm.user_id = ${readerId}::uuid))`;
}

/** A line nobody has answered whose role is as it was reviewed. */
function toAnswer(eb: LinesEb) {
  return eb.and([
    eb("l.answer", "is", null),
    sql<boolean>`${roleNowSql} = 'same'`,
  ]);
}

const LINE_COLUMNS = [
  "l.id",
  "l.place",
  "l.reviewId",
  "r.name as reviewName",
  "l.attributionId",
  "l.scope",
  "l.baseId",
  "l.baseName",
  "l.tableId",
  "l.tableName",
  "l.userId",
  "l.groupId",
  "l.groupName",
  "l.role",
  "l.madeRoleId",
  "l.madeRoleName",
  "l.instanceRole",
  "l.endsAt",
  "l.answer",
  "l.answeredAt",
  "l.note",
  "u.displayName as personName",
  "u.email as personEmail",
  "by.displayName as answeredByName",
  "by.email as answeredByEmail",
  "m.permissions as madePermissions",
] as const;

async function readLineRows(query: Lines, readerId: string | null) {
  return query
    .select(LINE_COLUMNS)
    .select([
      roleNowSql.as("roleNow"),
      ownLineSql(readerId).as("own"),
      sql<boolean>`u.disabled_at is not null`.as("personDisabled"),
    ])
    .execute();
}

type LineRow = Awaited<ReturnType<typeof readLineRows>>[number];

/**
 * What a line gave, as `mayGive` reads it: one of the shipped roles by
 * its key, a made role with the permissions it gives now. A role of
 * Administration gives nothing on a base.
 */
export function lineGiven(line: {
  role: string | null;
  madeRoleId: string | null;
  madeRoleName: string | null;
  madePermissions: string[] | null;
}): Given | null {
  const role = (ROLES as readonly string[]).includes(line.role ?? "")
    ? (line.role as Role)
    : null;
  return givenOf({
    role,
    madeId: line.madeRoleId,
    madeName: line.madeRoleName,
    madePermissions: line.madePermissions,
  });
}

/**
 * Whether someone may answer a line as one who manages the base's
 * members (ADR 0150, 3): they manage them, the role is one they could
 * give there (ADR 0128), and it is not their own. A role of
 * Administration is an administrator's to answer, in Administration.
 */
export function mayAnswerAsManager(
  bindings: readonly Binding[],
  line: {
    scope: string;
    baseId: string | null;
    tableId: string | null;
    userId: string | null;
    given: Given | null;
  },
  userId: string,
): boolean {
  if (line.scope === "instance" || !line.baseId || !line.given) return false;
  if (line.userId === userId) return false;
  const onBase = roleFor(bindings, "base", line.baseId);
  if (!roleGrants(onBase, "members.manage")) return false;
  const giver =
    line.scope === "table" && line.tableId
      ? effectiveTableRole(bindings, line.tableId, line.baseId)
      : onBase;
  return mayGive(giver, line.given);
}

/* ------------------------------------------------------------------ */
/* Starting and closing                                                */
/* ------------------------------------------------------------------ */

/**
 * Starts a review: its lines are the roles in what it covers that give
 * something now (ADR 0150, 2), copied in one statement. A review with no
 * role to review, or with more than one review copies, is refused, and
 * nothing is kept of it.
 */
export async function startReview(
  db: Database,
  actorId: string,
  input: StartReviewInput,
): Promise<{ id: string; lines: number }> {
  const dueAt = new Date(input.dueAt);
  if (dueAt.getTime() <= Date.now()) throw new AppError("end_in_past");
  const baseIds = input.baseIds ? [...new Set(input.baseIds)] : null;
  return db.transaction().execute(async (tx) => {
    if (baseIds) {
      const found = await tx
        .selectFrom("bases")
        .select("id")
        .where("id", "in", baseIds)
        .where("deletedAt", "is", null)
        .execute();
      if (found.length !== baseIds.length) {
        throw new AppError("unknown_base");
      }
    }
    const review = await tx
      .insertInto("accessReviews")
      .values({
        name: input.name,
        baseIds: baseIds ? sqlArray(baseIds, "uuid") : null,
        administration: input.administration,
        dueAt,
        startedBy: actorId,
        // Its last day so near that the start's notice is the reminder.
        remindedAt:
          dueAt.getTime() - Date.now() <= REMINDER_LEAD_MS ? new Date() : null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const covered = baseIds
      ? sql`and b.id = any(${sqlArray(baseIds, "uuid")})`
      : sql``;
    // The lines come in the order of their bases and tables, roles of
    // Administration last: `place` is that order, and paging follows it.
    const copied = await sql`
      insert into access_review_lines (
        review_id, place, attribution_id, scope, base_id, base_name, table_id,
        table_name, user_id, group_id, group_name, role, made_role_id,
        made_role_name, instance_role, ends_at
      )
      select ${review.id}::uuid,
        row_number() over (
          order by b.name nulls last, t.name nulls first, a.scope,
            a.instance_role, a.id
        ),
        a.id, a.scope::text, b.id, b.name, t.id,
        t.name, a.user_id, a.group_id, g.display_name, a.role::text,
        a.made_role_id, m.name, a.instance_role, a.ends_at
      from attributions a
      left join data_tables t on a.scope = 'table' and t.id = a.scope_id
      left join bases b on b.id = case a.scope
        when 'table' then t.base_id when 'base' then a.scope_id end
      left join groups g on g.id = a.group_id
      left join made_roles m on m.id = a.made_role_id
      where (a.ends_at is null or a.ends_at > now())
        and a.user_id is distinct from ${ERASED_USER_ID}::uuid
        and (
          (a.scope in ('base', 'table') and b.id is not null
            and b.deleted_at is null
            and (a.scope = 'base' or t.deleted_at is null) ${covered})
          or (${input.administration} and a.scope = 'instance'
            and a.instance_role <> 'administrator')
        )
    `.execute(tx);
    const lines = Number(copied.numAffectedRows ?? 0n);
    if (lines === 0) throw new AppError("review_empty");
    if (lines > ceilingOf("review.lines")) {
      throw new AppError("review_too_large");
    }
    return { id: review.id, lines };
  });
}

/**
 * Closes a review: nothing is answered after, and where each role stood
 * then is kept with its line, the evidence a later change does not move
 * (ADR 0150, 6).
 */
export async function closeReview(
  db: Database,
  actorId: string,
  reviewId: string,
): Promise<void> {
  const closed = await db.transaction().execute(async (tx) => {
    const done = await tx
      .updateTable("accessReviews")
      .set({ closedAt: new Date(), closedBy: actorId })
      .where("id", "=", reviewId)
      .where("closedAt", "is", null)
      .executeTakeFirst();
    if (done.numUpdatedRows === 0n) return false;
    await sql`
      update access_review_lines as l
      set now_at_close = (
        select ${roleLiveSql}
        from (select 1) as one
        left join attributions a on a.id = l.attribution_id
      )
      where l.review_id = ${reviewId}::uuid
    `.execute(tx);
    return true;
  });
  if (closed) return;
  const found = await db
    .selectFrom("accessReviews")
    .select("id")
    .where("id", "=", reviewId)
    .executeTakeFirst();
  throw new AppError(found ? "review_closed" : "no_row");
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

/** A review as its list and its page show it, with its counts. */
function reviewsQuery(db: Pick<Database, "selectFrom">) {
  return db
    .selectFrom("accessReviews as r")
    .leftJoin("users as s", "s.id", "r.startedBy")
    .leftJoin("users as c", "c.id", "r.closedBy")
    .select([
      "r.id",
      "r.name",
      "r.dueAt",
      "r.startedAt",
      "r.closedAt",
      "r.administration",
      sql<number | null>`cardinality(r.base_ids)`.as("bases"),
      "s.displayName as startedByName",
      "c.displayName as closedByName",
      sql<number>`(select count(*)::int from access_review_lines l where l.review_id = r.id)`.as(
        "lines",
      ),
      sql<number>`(select count(*)::int from access_review_lines l where l.review_id = r.id and l.answer = 'keep')`.as(
        "kept",
      ),
      sql<number>`(select count(*)::int from access_review_lines l where l.review_id = r.id and l.answer = 'remove')`.as(
        "removed",
      ),
      sql<number>`(select count(*)::int from access_review_lines l left join attributions a on a.id = l.attribution_id where l.review_id = r.id and l.answer is null and ${roleNowSql} = 'same')`.as(
        "toAnswer",
      ),
    ]);
}

type ReviewRow = Awaited<
  ReturnType<ReturnType<typeof reviewsQuery>["execute"]>
>[number];

function reviewOut(row: ReviewRow) {
  return {
    id: row.id,
    name: row.name,
    dueAt: row.dueAt.toISOString(),
    startedAt: row.startedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    administration: row.administration,
    bases: row.bases,
    startedBy: row.startedByName,
    closedBy: row.closedByName,
    lines: row.lines,
    kept: row.kept,
    removed: row.removed,
    toAnswer: row.toAnswer,
  };
}

export type ReviewSummary = ReturnType<typeof reviewOut>;

/** The reviews of the instance, the latest first. */
export async function listReviews(db: Database): Promise<ReviewSummary[]> {
  const rows = await reviewsQuery(db)
    .orderBy("r.startedAt", "desc")
    .limit(200)
    .execute();
  return rows.map(reviewOut);
}

export async function readReview(
  db: Database,
  reviewId: string,
): Promise<ReviewSummary> {
  const row = await reviewsQuery(db)
    .where("r.id", "=", reviewId)
    .executeTakeFirst();
  if (!row) throw new AppError("no_row");
  return reviewOut(row);
}

function lineOut(row: LineRow) {
  return {
    id: row.id,
    scope: row.scope as LineScope,
    baseId: row.baseId,
    base: row.baseName,
    tableId: row.tableId,
    table: row.tableName,
    userId: row.userId,
    person: row.personName,
    email: row.personEmail,
    disabled: row.personDisabled,
    groupId: row.groupId,
    group: row.groupName,
    role: row.role,
    madeRole: row.madeRoleName,
    instanceRole: row.instanceRole,
    endsAt: row.endsAt?.toISOString() ?? null,
    now: row.roleNow,
    own: row.own,
    answer: row.answer as "keep" | "remove" | null,
    answeredBy: row.answeredByName,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    note: row.note,
  };
}

export type ReviewLine = ReturnType<typeof lineOut>;

/** Which lines a page shows: to answer, answered, or all. */
function shown(query: Lines, show: ReviewLinesInput["show"]): Lines {
  if (show === "to_answer") return query.where(toAnswer);
  if (show === "answered") return query.where("l.answer", "is not", null);
  return query;
}

/** One page of a review's lines, for Administration: every line. */
export async function readLines(
  db: Database,
  input: ReviewLinesInput,
  readerId: string,
): Promise<{ lines: ReviewLine[]; next: number | null }> {
  let query = shown(
    linesQuery(db).where("l.reviewId", "=", input.reviewId),
    input.show,
  );
  if (input.after !== undefined) {
    query = query.where("l.place", ">", input.after);
  }
  const rows = await readLineRows(
    query.orderBy("l.place").limit(input.limit + 1),
    readerId,
  );
  return paged(rows, input.limit);
}

function paged(
  rows: readonly LineRow[],
  limit: number,
): { lines: ReviewLine[]; next: number | null } {
  const page = rows.slice(0, limit);
  return {
    lines: page.map(lineOut),
    next: rows.length > limit ? (page.at(-1)?.place ?? null) : null,
  };
}

/* ------------------------------------------------------------------ */
/* What a base's manager answers                                       */
/* ------------------------------------------------------------------ */

/** The made roles of the instance, as `mayGive` reads them. */
async function madeRolesNow(
  db: Pick<Database, "selectFrom">,
): Promise<MadeRole[]> {
  const rows = await db
    .selectFrom("madeRoles as m")
    .select([
      "m.id as madeId",
      "m.name as madeName",
      "m.permissions as madePermissions",
    ])
    .execute();
  return rows.flatMap((row) => {
    const given = givenOf({ role: null, ...row });
    return given && typeof given !== "string" ? [given] : [];
  });
}

/**
 * The lines a person may answer as one who manages a base's members, as
 * one condition: on each base they manage, the roles they could give
 * there, on the base and on its tables; on a table where a role of their
 * own gives them more, the roles that gives. Never their own line.
 */
function managedLines(
  bindings: readonly Binding[],
  made: readonly MadeRole[],
  userId: string,
) {
  const roles = (giver: Grant | null) => ({
    shipped: ROLES.filter((role) => mayGive(giver, role)),
    made: made.filter((role) => mayGive(giver, role)).map((role) => role.id),
  });
  const bases = [
    ...new Set(
      bindings.flatMap((binding) =>
        binding.scope === "base" ? [binding.scopeId] : [],
      ),
    ),
  ].filter((baseId) =>
    roleGrants(roleFor(bindings, "base", baseId), "members.manage"),
  );
  // Tables on which a role of their own adds to what their base gives.
  const ownTables = [
    ...new Set(
      bindings.flatMap((binding) =>
        binding.scope === "table" ? [binding.scopeId] : [],
      ),
    ),
  ];
  return (eb: LinesEb) => {
    const given = (set: ReturnType<typeof roles>) =>
      eb.or([
        ...(set.shipped.length > 0 ? [eb("l.role", "in", set.shipped)] : []),
        ...(set.made.length > 0 ? [eb("l.madeRoleId", "in", set.made)] : []),
      ]);
    const onBases = bases.map((baseId) =>
      eb.and([
        eb("l.baseId", "=", baseId),
        eb.or([
          eb.and([
            eb.or([
              eb("l.scope", "=", "base"),
              eb.and([
                eb("l.scope", "=", "table"),
                ownTables.length > 0
                  ? eb("l.tableId", "not in", ownTables)
                  : sql<boolean>`true`,
              ]),
            ]),
            given(roles(roleFor(bindings, "base", baseId))),
          ]),
          ...ownTables.map((tableId) =>
            eb.and([
              eb("l.scope", "=", "table"),
              eb("l.tableId", "=", tableId),
              given(roles(effectiveTableRole(bindings, tableId, baseId))),
            ]),
          ),
        ]),
      ]),
    );
    return eb.and([
      onBases.length > 0 ? eb.or(onBases) : sql<boolean>`false`,
      sql<boolean>`not ${ownLineSql(userId)}`,
      // A base in the trash gives nothing, and asks nothing.
      sql<boolean>`b.deleted_at is null`,
      sql<boolean>`(l.scope <> 'table' or t.deleted_at is null)`,
    ]);
  };
}

/** The open reviews that ask this person to answer lines, and how many. */
export async function reviewsToAnswer(
  db: Database,
  actor: { id: string; bindings: readonly Binding[] },
): Promise<{ id: string; name: string; dueAt: string; toAnswer: number }[]> {
  const open = await db
    .selectFrom("accessReviews")
    .select(["id", "name", "dueAt"])
    .where("closedAt", "is", null)
    .orderBy("dueAt")
    .limit(100)
    .execute();
  if (open.length === 0) return [];
  const mine = managedLines(actor.bindings, await madeRolesNow(db), actor.id);
  const counts = await linesQuery(db)
    .select(["l.reviewId", sql<number>`count(*)::int`.as("count")])
    .where(
      "l.reviewId",
      "in",
      open.map((review) => review.id),
    )
    .where(toAnswer)
    .where(mine)
    .groupBy("l.reviewId")
    .execute();
  const byReview = new Map(counts.map((row) => [row.reviewId, row.count]));
  return open.flatMap((review) => {
    const toAnswerHere = byReview.get(review.id) ?? 0;
    return toAnswerHere > 0
      ? [
          {
            id: review.id,
            name: review.name,
            dueAt: review.dueAt.toISOString(),
            toAnswer: toAnswerHere,
          },
        ]
      : [];
  });
}

/**
 * A review as a base's manager reads it: its name, its last day, and the
 * lines they may answer. Refused alike when it does not exist and when it
 * holds nothing of theirs.
 */
export async function readManagedReview(
  db: Database,
  actor: { id: string; bindings: readonly Binding[] },
  input: ReviewLinesInput,
): Promise<{
  review: { id: string; name: string; dueAt: string; closed: boolean };
  toAnswer: number;
  lines: ReviewLine[];
  next: number | null;
}> {
  const review = await db
    .selectFrom("accessReviews")
    .select(["id", "name", "dueAt", "closedAt"])
    .where("id", "=", input.reviewId)
    .executeTakeFirst();
  const mine = managedLines(actor.bindings, await madeRolesNow(db), actor.id);
  const count = review
    ? await linesQuery(db)
        .select([
          sql<number>`count(*)::int`.as("all"),
          sql<number>`count(*) filter (where l.answer is null and ${roleNowSql} = 'same')::int`.as(
            "toAnswer",
          ),
        ])
        .where("l.reviewId", "=", review.id)
        .where(mine)
        .executeTakeFirstOrThrow()
    : null;
  if (!review || !count || count.all === 0) {
    throw new AppError("access_denied");
  }
  let query = shown(
    linesQuery(db).where("l.reviewId", "=", review.id).where(mine),
    input.show,
  );
  if (input.after !== undefined) {
    query = query.where("l.place", ">", input.after);
  }
  const rows = await readLineRows(
    query.orderBy("l.place").limit(input.limit + 1),
    actor.id,
  );
  return {
    review: {
      id: review.id,
      name: review.name,
      dueAt: review.dueAt.toISOString(),
      closed: review.closedAt !== null,
    },
    toAnswer: count.toAnswer,
    ...paged(rows, input.limit),
  };
}

/** One line with its review, for whoever is about to answer it. */
export async function findLine(db: Database, lineId: string) {
  const [row] = await readLineRows(
    linesQuery(db).where("l.id", "=", lineId),
    null,
  );
  return row ? { ...row, given: lineGiven(row) } : null;
}

export type FoundLine = NonNullable<Awaited<ReturnType<typeof findLine>>>;

/* ------------------------------------------------------------------ */
/* Answering                                                           */
/* ------------------------------------------------------------------ */

/**
 * Keeps or removes the role a line copied (ADR 0150, 4), for someone the
 * caller already found may answer it. Decided again under the line's and
 * the role's locks: the review is open, the role is as it was reviewed,
 * it is not the caller's own, and a role removed stays so. Removing it
 * takes it away as its own page would, on the change trail under the
 * caller's name, the review its reason; a base keeps an owner.
 */
export async function answerLine(
  db: Database,
  actorId: string,
  line: FoundLine,
  input: AnswerReviewLineInput,
): Promise<void> {
  if (line.userId === actorId) throw new AppError("review_own_role");
  await withAudit(
    db,
    {
      userId: actorId,
      ...(line.scope === "table" && line.tableId
        ? { tableId: line.tableId }
        : {}),
      source: "review",
      reason: `Access review: ${line.reviewName}`,
    },
    async (tx) => {
      const held = await tx
        .selectFrom("accessReviewLines as l")
        .innerJoin("accessReviews as r", "r.id", "l.reviewId")
        .select(["l.answer", "l.attributionId", "r.closedAt"])
        .where("l.id", "=", line.id)
        .forUpdate()
        .executeTakeFirst();
      if (!held) throw new AppError("no_row");
      if (held.closedAt !== null) throw new AppError("review_closed");
      if (held.answer === "remove") throw new AppError("review_line_changed");
      // A role of a group the caller is in is theirs too.
      if (line.groupId !== null) {
        const member = await tx
          .selectFrom("groupMembers")
          .select("userId")
          .where("groupId", "=", line.groupId)
          .where("userId", "=", actorId)
          .executeTakeFirst();
        if (member) throw new AppError("review_own_role");
      }
      // A base's owner removed: the base first, as every change of its
      // owners locks it, then the role.
      const ownerOfBase =
        input.answer === "remove" &&
        line.scope === "base" &&
        line.role === "owner" &&
        line.baseId !== null;
      if (ownerOfBase) await lockedOwners(tx, line.baseId ?? "");
      const role = await tx
        .selectFrom("attributions")
        .select(["id", "role", "madeRoleId", "instanceRole", "endsAt"])
        .where("id", "=", held.attributionId)
        .forUpdate()
        .executeTakeFirst();
      if (
        !role ||
        (role.endsAt !== null && role.endsAt.getTime() <= Date.now()) ||
        (role.role ?? null) !== line.role ||
        role.madeRoleId !== line.madeRoleId ||
        role.instanceRole !== line.instanceRole
      ) {
        throw new AppError("review_line_changed");
      }
      if (input.answer === "remove") {
        await removeRole(tx, actorId, line, ownerOfBase);
      }
      await tx
        .updateTable("accessReviewLines")
        .set({
          answer: input.answer,
          answeredBy: actorId,
          answeredAt: new Date(),
          note: input.note ? input.note : null,
        })
        .where("id", "=", line.id)
        .execute();
    },
  );
}

/**
 * Takes away the role a line copied, as its own page would; a base's
 * owner only when another remains (its base already locked).
 */
async function removeRole(
  tx: Parameters<Parameters<typeof withAudit>[2]>[0],
  actorId: string,
  line: FoundLine,
  ownerOfBase: boolean,
): Promise<void> {
  await tx
    .deleteFrom("attributions")
    .where("id", "=", line.attributionId)
    .execute();
  if (ownerOfBase && (await ownerIds(tx, line.baseId ?? "")).length === 0) {
    throw new AppError("invalid_owner");
  }
  if (line.scope === "instance" && line.instanceRole) {
    await recordAuthEvent(tx, {
      action: "account_updated",
      userId: line.userId,
      actorId,
      method: "admin",
      detail: `${line.instanceRole}_revoked`,
    });
  }
}

/* ------------------------------------------------------------------ */
/* The evidence                                                        */
/* ------------------------------------------------------------------ */

/**
 * A review whole as CSV, line by line: the role reviewed, where it stands
 * now, the answer, who gave it and when, and its note.
 */
export async function reviewCsv(
  db: Database,
  reviewId: string,
): Promise<string> {
  const review = await readReview(db, reviewId);
  const rows = await readLineRows(
    linesQuery(db).where("l.reviewId", "=", reviewId).orderBy("l.place"),
    null,
  );
  const header = [
    "review",
    "base",
    "table",
    "email",
    "displayName",
    "group",
    "role",
    "endsAt",
    "now",
    "answer",
    "answeredBy",
    "answeredAt",
    "note",
  ];
  const lines = rows.map((row) => [
    review.name,
    row.baseName ?? "",
    row.tableName ?? "",
    row.personEmail ?? "",
    row.personName ?? "",
    row.groupName ?? "",
    row.instanceRole ?? row.role ?? row.madeRoleName ?? "",
    row.endsAt?.toISOString() ?? "",
    row.roleNow,
    row.answer ?? "",
    row.answeredByEmail ?? "",
    row.answeredAt?.toISOString() ?? "",
    row.note ?? "",
  ]);
  return `${[header, ...lines]
    .map((line) => line.map(csvField).join(","))
    .join("\r\n")}\r\n`;
}

/* ------------------------------------------------------------------ */
/* Who is told                                                         */
/* ------------------------------------------------------------------ */

/**
 * For each person who manages a base the review covers, how many of its
 * lines still to answer are theirs to answer: each manager is matched
 * with the lines of the bases they manage only.
 */
export async function managersToTell(
  db: Database,
  reviewId: string,
  bindingsOf: (userIds: readonly string[]) => Promise<Map<string, Binding[]>>,
): Promise<Map<string, number>> {
  const open = await linesQuery(db)
    .select([
      "l.baseId",
      "l.tableId",
      "l.scope",
      "l.userId",
      "l.groupId",
      "l.role",
      "l.madeRoleId",
      "l.madeRoleName",
      "m.permissions as madePermissions",
    ])
    .where("l.reviewId", "=", reviewId)
    .where("l.scope", "<>", "instance")
    .where(toAnswer)
    // A base or a table in the trash asks nothing of its managers.
    .where(sql<boolean>`b.deleted_at is null`)
    .where(sql<boolean>`(l.scope <> 'table' or t.deleted_at is null)`)
    .execute();
  const linesOf = new Map<string, typeof open>();
  for (const line of open) {
    if (!line.baseId) continue;
    linesOf.set(line.baseId, [...(linesOf.get(line.baseId) ?? []), line]);
  }
  if (linesOf.size === 0) return new Map();
  // Who manages members on those bases, by their own role or a group's.
  const packs = ROLES.filter((role) => roleGrants(role, "members.manage"));
  const pairs = await db
    .selectFrom("attributions as a")
    .leftJoin("groupMembers as gm", "gm.groupId", "a.groupId")
    .leftJoin("madeRoles as mr", "mr.id", "a.madeRoleId")
    .innerJoin("users as u", (join) =>
      join.on(sql<boolean>`u.id = coalesce(a.user_id, gm.user_id)`),
    )
    .select(["u.id as userId", "a.scopeId as baseId"])
    .distinct()
    .where("a.scope", "=", "base")
    .where("a.scopeId", "in", [...linesOf.keys()])
    .where("u.disabledAt", "is", null)
    .where((eb) =>
      eb.or([
        eb("a.role", "in", packs),
        sql<boolean>`mr.permissions ? 'members.manage'`,
      ]),
    )
    .where(sql<boolean>`(a.ends_at is null or a.ends_at > now())`)
    .execute();
  const basesOf = new Map<string, Set<string>>();
  for (const pair of pairs) {
    if (!pair.baseId) continue;
    const held = basesOf.get(pair.userId) ?? new Set<string>();
    held.add(pair.baseId);
    basesOf.set(pair.userId, held);
  }
  if (basesOf.size === 0) return new Map();
  const bindings = await bindingsOf([...basesOf.keys()]);
  const groups = await db
    .selectFrom("groupMembers")
    .select(["groupId", "userId"])
    .where("userId", "in", [...basesOf.keys()])
    .execute();
  const inGroup = new Set(
    groups.map((row) => `${row.groupId}\u0000${row.userId}`),
  );
  const counts = new Map<string, number>();
  for (const [userId, bases] of basesOf) {
    const held = bindings.get(userId) ?? [];
    let count = 0;
    for (const baseId of bases) {
      for (const line of linesOf.get(baseId) ?? []) {
        if (line.groupId && inGroup.has(`${line.groupId}\u0000${userId}`)) {
          continue;
        }
        if (
          mayAnswerAsManager(held, { ...line, given: lineGiven(line) }, userId)
        ) {
          count += 1;
        }
      }
    }
    if (count > 0) counts.set(userId, count);
  }
  return counts;
}

/**
 * The administrators to tell, but the one named, and how many lines of
 * the review are left to answer.
 */
export async function administratorsToTell(
  db: Database,
  reviewId: string,
  but: string | null,
): Promise<{ ids: string[]; toAnswer: number }> {
  const [admins, count] = await Promise.all([
    db
      .selectFrom("users as u")
      .select("u.id")
      .where("u.disabledAt", "is", null)
      .where(isAdminOf("u.id"))
      .where("u.id", "<>", but ?? ERASED_USER_ID)
      .execute(),
    linesQuery(db)
      .select(sql<number>`count(*)::int`.as("count"))
      .where("l.reviewId", "=", reviewId)
      .where(toAnswer)
      .executeTakeFirstOrThrow(),
  ]);
  return { ids: admins.map((row) => row.id), toAnswer: count.count };
}
