import {
  AppError,
  type Binding,
  effectiveTableRole,
  type ErrorCode,
  type Grant,
  type Permission,
  roleFor,
  roleGrants,
  tokenMay,
} from "@anygriddb/core";
import { demand, demandAll, holds } from "../access/declaration.js";
import {
  assertEnrolled,
  loadBindings,
  readingBindings,
  scopeBindings,
} from "../auth/access.js";
import { type SessionUser, withActingRights } from "../auth/session.js";
import { readGateSettings } from "../settings.js";
import { readerEngine } from "../data/acl.js";
import type { TableRow } from "../data/engine.js";
import { sessionBindings } from "../data/emergency-access.js";
import { liveBase } from "../data/live.js";
import { rowsInScope } from "../data/rows.js";
import { findLiveTable } from "../services/rows.js";
import type { Context } from "./context.js";
import { requireUser, sharedLookup } from "./init.js";
import { mapProcedureError } from "./map-error.js";

export type Actor = { user: SessionUser; bindings: Binding[] };

/** Runs a procedure body and maps its failure to a public tRPC error. */
export async function handle<T>(
  ctx: Context,
  body: () => Promise<T>,
): Promise<T> {
  try {
    return await body();
  } catch (error) {
    mapProcedureError(error, ctx.req.log);
  }
}

/**
 * Session or token user, their bindings, and the MFA gate. The procedures
 * of one request that ask at the same moment share one answer.
 */
export function authorize(ctx: Context, creatingBase = false): Promise<Actor> {
  return sharedLookup(ctx, creatingBase ? "actor:base" : "actor", () =>
    findActor(ctx, creatingBase),
  );
}

async function findActor(ctx: Context, creatingBase: boolean): Promise<Actor> {
  const account = await requireUser(ctx);
  const user = withActingRights(account);
  if (
    creatingBase &&
    (await readGateSettings(ctx.db)).baseCreation === "admins" &&
    !holds(user, "bases.create")
  ) {
    throw new AppError("base_creation_restricted");
  }
  const raw = await loadBindings(ctx.db, user.actingAs?.id ?? user.id);
  await assertEnrolled(ctx.db, account, raw, creatingBase);
  if (
    creatingBase &&
    ctx.tokenScope &&
    (ctx.tokenScope.baseIds || ctx.tokenScope.readOnly)
  ) {
    throw new AppError("access_denied");
  }
  // A person's own session also reads the bases they have open as an
  // administrator (ADR 0074); a token keeps to the account's roles.
  const own = ctx.tokenScope
    ? raw
    : await sessionBindings(
        ctx.db,
        user.actingAs ? { id: user.actingAs.id, isAdmin: false } : user,
        raw,
      );
  return { user, bindings: await scopeBindings(ctx.db, own, ctx.tokenScope) };
}

/**
 * Authenticated caller who already satisfies the instance MFA policy.
 * Use for personal surfaces (notifications, shortcuts) that must not
 * bypass enrollment the way `requireUser` alone would.
 */
export async function requireEnrolledUser(ctx: Context): Promise<SessionUser> {
  return (await authorize(ctx)).user;
}

export type TableAccess = Actor & { table: TableRow; role: Grant };

/**
 * Of the rows a log names, those the person reads by their rules on the
 * table: a log of what changed (a webhook's deliveries, an automation's
 * runs) names, and shows what was done on, only these to them.
 */
export async function rowsTheyRead(
  ctx: Context,
  access: TableAccess,
  rowIds: readonly (string | null)[],
): Promise<ReadonlySet<string>> {
  const named = rowIds.filter((rowId): rowId is string => rowId !== null);
  if (named.length === 0) return new Set();
  const { engine } = await readerEngine(ctx.db, access.table.id, {
    userId: access.user.id,
    bindings: access.bindings,
  });
  return new Set(await rowsInScope(ctx.db, engine, named, "rows.read"));
}

/**
 * For an act that needs a second permission besides the one its guard
 * asked (a base's public link is the base's and a publication; its
 * snapshot is the base's and an export): refused as the guard refuses.
 */
export function assertGrants(role: Grant, permission: Permission): void {
  demand(role, permission);
}

/** The same, for an act that asks several permissions besides its guard's. */
export function assertGrantsAll(
  role: Grant,
  permissions: readonly Permission[],
): void {
  demandAll(role, permissions);
}

/**
 * Rows read through a token are an extraction (ADR 0131, §6): a token, an
 * application's included, reads rows only where its role also exports. A
 * session reads them, the API console's included.
 */
export function assertTokenMayExport(ctx: Context, role: Grant | null): void {
  if (ctx.tokenScope) demand(role, "data.export");
}

/**
 * Reads what a table's rows hold: `rows.read` or what the read asks
 * instead, and an export for a token, which reads through the roles that
 * give it.
 */
export async function guardTableRows(
  ctx: Context,
  tableId: string,
  permission: Permission = "rows.read",
): Promise<TableAccess> {
  const access = await guardTable(ctx, tableId, permission);
  assertTokenMayExport(ctx, access.role);
  return {
    ...access,
    bindings: readingBindings(ctx.tokenScope, access.bindings),
  };
}

/** Authorizes `permission` on a table, with the base role as fallback. */
export async function guardTable(
  ctx: Context,
  tableId: string,
  permission: Permission,
): Promise<TableAccess> {
  return tableAccess(ctx, await authorize(ctx), tableId, permission);
}

/**
 * Who reaches a base is a person's decision (ADR 0151): a token, whatever
 * its role and scope, asks nothing a person alone does. Asked once the
 * caller is known, before anything is looked up.
 */
function refuseToken(ctx: Context, permission: Permission): void {
  if (ctx.tokenScope && !tokenMay(permission)) {
    throw new AppError("access_denied");
  }
}

/**
 * A refusal heard as any other, answered `absent` to someone who holds no
 * role where the thing is.
 */
function refusal(error: unknown, absent: ErrorCode | undefined): unknown {
  return absent && error instanceof AppError ? new AppError(absent) : error;
}

/**
 * The same, for a caller already asked who they are. A procedure given the
 * id of something a table holds (a view, a webhook, a comment) asks
 * `authorize` first, finds the table, then comes here: someone who is not
 * signed in is told so, and nothing of whether the id names anything.
 *
 * `absent` is what the procedure answers for an id that names nothing:
 * whoever holds no role where the thing is gets that answer too, so that
 * an account with no right cannot tell an id that names something from
 * one that names nothing. Who holds a role there, without the one asked,
 * is refused as before: they may already see what the table holds.
 */
export async function tableAccess(
  ctx: Context,
  actor: Actor,
  tableId: string,
  permission: Permission,
  absent?: ErrorCode,
): Promise<TableAccess> {
  refuseToken(ctx, permission);
  // A table that is not there (in the trash, or in a base in the trash)
  // is refused as one the caller has no role on: another answer would
  // tell someone with no right whether an id names anything.
  const table = await findLiveTable(ctx.db, tableId);
  if (!table) throw new AppError(absent ?? "access_denied");
  const role = effectiveTableRole(actor.bindings, table.id, table.baseId);
  try {
    demand(role, permission);
  } catch (error) {
    throw refusal(error, role === null ? absent : undefined);
  }
  return { ...actor, table, role };
}

export async function guardBase(
  ctx: Context,
  baseId: string,
  permission: Permission,
  creatingBase = false,
  reach: BaseReach = "base",
): Promise<Actor & { role: Grant }> {
  return baseAccess(
    ctx,
    await authorize(ctx, creatingBase),
    baseId,
    permission,
    reach,
  );
}

/**
 * How a base is reached: by a role on the base itself, or, for what shows
 * of a base only what reaches each table (its activity, its trash, a
 * shortcut, the dashboards of tables one reads), by a role on one of its
 * tables too (ADR 0131).
 */
export type BaseReach = "base" | "tables";

/** What a role on a table gives on its base: to see it, and no more. */
const SEES_BASE: Grant = {
  role: null,
  shipped: [],
  made: [],
  permissions: ["rows.read"],
};

async function seenThroughTables(
  ctx: Context,
  bindings: readonly Binding[],
  baseId: string,
): Promise<Grant | null> {
  const tables = bindings
    .filter(
      (binding) =>
        binding.scope === "table" && roleGrants(binding.role, "rows.read"),
    )
    .map((binding) => binding.scopeId);
  if (tables.length === 0) return null;
  const found = await ctx.db
    .selectFrom("dataTables")
    .select("id")
    .where("baseId", "=", baseId)
    .where("id", "in", tables)
    .executeTakeFirst();
  return found ? SEES_BASE : null;
}

/**
 * The same, for a caller already asked who they are: see `tableAccess`,
 * `absent` included.
 */
export async function baseAccess(
  ctx: Context,
  actor: Actor,
  baseId: string,
  permission: Permission,
  reach: BaseReach = "base",
  absent?: ErrorCode,
): Promise<Actor & { role: Grant }> {
  refuseToken(ctx, permission);
  const base = await ctx.db
    .selectFrom("bases")
    .select("id")
    .where("id", "=", baseId)
    .where(liveBase())
    .executeTakeFirst();
  // As for a table: a base that is not there is one the caller has no
  // role on.
  if (!base) {
    throw new AppError(absent ?? "access_denied");
  }
  const role =
    roleFor(actor.bindings, "base", baseId) ??
    (reach === "tables" && permission === "rows.read"
      ? await seenThroughTables(ctx, actor.bindings, baseId)
      : null);
  // Someone with a role on one of its tables sees the base, and is
  // refused as a member is; anyone else is told what an absent id is.
  const stranger =
    absent !== undefined &&
    role === null &&
    (await seenThroughTables(ctx, actor.bindings, baseId)) === null;
  try {
    demand(role, permission);
  } catch (error) {
    throw refusal(error, stranger ? absent : undefined);
  }
  return { ...actor, role };
}
