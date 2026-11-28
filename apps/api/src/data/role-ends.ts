/**
 * A role given until a date (ADR 0146, 0147): its end set and taken away
 * where the role is given or from Administration, and the roles that have
 * ended removed within the hour, written to the change trail as ended,
 * and a role of Administration to the sign-in trail too.
 */
import {
  AppError,
  type AclSubject,
  type InstanceCaller,
} from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { recordAuthEvent } from "../auth/auth-events.js";
import { withAudit } from "./audit-context.js";
import { ERASED_USER_ID } from "./erasure.js";

/** The most roles one pass removes: the next hour takes the rest. */
const ENDED_PER_PASS = 500;

/**
 * Sets when a person's or a group's own role on a base or a table ends,
 * or takes the end away (`endsAt` null). An owner's role does not end, and
 * an end is to come. Under the giver's name on the change trail.
 */
export async function setRoleEnd(
  db: Database,
  actorId: string,
  input: {
    scope: "base" | "table";
    scopeId: string;
    subject: AclSubject;
    endsAt: Date | null;
  },
): Promise<void> {
  if (input.endsAt && input.endsAt.getTime() <= Date.now()) {
    throw new AppError("end_in_past");
  }
  const updated = await withAudit(
    db,
    {
      userId: actorId,
      ...(input.scope === "table" ? { tableId: input.scopeId } : {}),
      source: "web",
    },
    async (tx) => {
      const query = tx
        .updateTable("attributions")
        .set({ endsAt: input.endsAt })
        .where("scope", "=", input.scope)
        .where("scopeId", "=", input.scopeId);
      const subject =
        "userId" in input.subject
          ? query.where("userId", "=", input.subject.userId)
          : query.where("groupId", "=", input.subject.groupId);
      // An owner's role does not end: the base would be left without one.
      const owner = await tx
        .selectFrom("attributions")
        .select("id")
        .where("scope", "=", input.scope)
        .where("scopeId", "=", input.scopeId)
        .where("role", "=", "owner")
        .where(
          "userId" in input.subject ? "userId" : "groupId",
          "=",
          "userId" in input.subject
            ? input.subject.userId
            : input.subject.groupId,
        )
        .executeTakeFirst();
      if (owner && input.endsAt) throw new AppError("owner_never_ends");
      return subject.executeTakeFirst();
    },
  );
  if (updated.numUpdatedRows === 0n) throw new AppError("role_not_given");
}

/**
 * Sets when someone's role of Administration ends, or takes the end away
 * (ADR 0147): under the administrator's name on the change trail, and on
 * the sign-in trail as every change of a role of Administration is. An
 * administrator's role does not end: the instance keeps its own.
 */
export async function setInstanceRoleEnd(
  db: Database,
  actorId: string,
  input: { userId: string; role: InstanceCaller; endsAt: Date | null },
): Promise<void> {
  if (input.role === "administrator") {
    throw new AppError("administrator_never_ends");
  }
  if (input.endsAt && input.endsAt.getTime() <= Date.now()) {
    throw new AppError("end_in_past");
  }
  await withAudit(db, { userId: actorId, source: "web" }, async (tx) => {
    const held = await tx
      .selectFrom("attributions")
      .select(["id", "endsAt"])
      .where("userId", "=", input.userId)
      .where("scope", "=", "instance")
      .where("instanceRole", "=", input.role)
      .where((eb) =>
        eb.or([eb("endsAt", "is", null), eb("endsAt", ">", new Date())]),
      )
      .forUpdate()
      .executeTakeFirst();
    if (!held) throw new AppError("role_not_given");
    if (
      (held.endsAt?.getTime() ?? null) === (input.endsAt?.getTime() ?? null)
    ) {
      return;
    }
    await tx
      .updateTable("attributions")
      .set({ endsAt: input.endsAt })
      .where("id", "=", held.id)
      .execute();
    await recordAuthEvent(tx, {
      action: "account_updated",
      userId: input.userId,
      actorId,
      method: "admin",
      detail: `${input.role}_${input.endsAt ? "until" : "no_end"}`,
    });
  });
}

/**
 * Removes the roles whose end has come, each under the name of whoever
 * gave it, from the source `ended`: the trail says a role ended, not that
 * someone took it away. A role of Administration that ends is written to
 * the sign-in trail as well. Returns how many went.
 */
export async function endRoles(db: Database): Promise<number> {
  const ended = await db
    .selectFrom("attributions")
    .select(["id", "givenBy", "scope", "scopeId", "userId", "instanceRole"])
    .where("endsAt", "<=", new Date())
    .orderBy("endsAt")
    .limit(ENDED_PER_PASS)
    .execute();
  for (const role of ended) {
    await withAudit(
      db,
      {
        userId: role.givenBy ?? ERASED_USER_ID,
        ...(role.scope === "table" && role.scopeId
          ? { tableId: role.scopeId }
          : {}),
        source: "ended",
      },
      async (tx) => {
        const gone = await tx
          .deleteFrom("attributions")
          .where("id", "=", role.id)
          .where("endsAt", "<=", new Date())
          .executeTakeFirst();
        if (gone.numDeletedRows === 0n || role.instanceRole === null) return;
        await recordAuthEvent(tx, {
          action: "account_updated",
          userId: role.userId,
          actorId: role.givenBy,
          detail: `${role.instanceRole}_ended`,
        });
      },
    );
  }
  return ended.length;
}
