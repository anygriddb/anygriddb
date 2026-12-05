/**
 * What an application's token reaches of each base (ADR 0094): the consent
 * gives only bases it reaches something of, and its page says what.
 */
import type { Database } from "@anygriddb/db";
import { granted } from "../access/declaration.js";
import { loadBindings } from "../auth/access.js";
import { liveBase, liveTable } from "../data/live.js";

export type BaseReach = {
  id: string;
  name: string;
  /** Null for the whole base; otherwise the only tables reached there. */
  tables: Array<{ id: string; name: string }> | null;
};

/**
 * What a token of this account, given a base, reaches there now, as
 * `scopeBindings` narrows it at each use: the whole base through a role on
 * it that reads rows and lets a token in, or only the tables a role on each
 * does. A base it reaches nothing of, or in the trash, is left out, and so
 * is a table in the trash.
 */
export async function tokenReach(
  db: Database,
  userId: string,
): Promise<BaseReach[]> {
  const usable = (await loadBindings(db, userId)).filter(
    (binding) =>
      granted(binding.role, "rows.read") && granted(binding.role, "api.access"),
  );
  const whole = new Set(
    usable
      .filter((binding) => binding.scope === "base")
      .map((binding) => binding.scopeId),
  );
  const tableIds = usable
    .filter((binding) => binding.scope === "table")
    .map((binding) => binding.scopeId);
  const [bases, tables] = await Promise.all([
    whole.size === 0
      ? []
      : db
          .selectFrom("bases")
          .select(["id", "name"])
          .where("id", "in", [...whole])
          .where(liveBase())
          .execute(),
    tableIds.length === 0
      ? []
      : db
          .selectFrom("dataTables as t")
          .innerJoin("bases as b", "b.id", "t.baseId")
          .select(["t.id", "t.name", "b.id as baseId", "b.name as baseName"])
          .where("t.id", "in", tableIds)
          .where(liveTable("t"))
          .where(liveBase("b"))
          .orderBy("t.position", "asc")
          .execute(),
  ]);
  const reach = new Map<string, BaseReach>(
    bases.map((base) => [base.id, { ...base, tables: null }]),
  );
  for (const table of tables) {
    if (whole.has(table.baseId)) continue;
    const base = reach.get(table.baseId) ?? {
      id: table.baseId,
      name: table.baseName,
      tables: [],
    };
    base.tables?.push({ id: table.id, name: table.name });
    reach.set(table.baseId, base);
  }
  return [...reach.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );
}
