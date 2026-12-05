import type { Database } from "@anygriddb/db";
import { sql, type RawBuilder } from "kysely";

/**
 * Rows outside the trash. Every read of the catalog goes through these.
 * Each takes the alias its table has in the query.
 */
function live(reference: string): RawBuilder<boolean> {
  return sql<boolean>`${sql.ref(`${reference}.deletedAt`)} is null`;
}
export const liveBase = (alias = "bases") => live(alias);
export const liveTable = (alias = "dataTables") => live(alias);
export const liveColumn = (alias = "dataColumns") => live(alias);
export const liveView = (alias = "views") => live(alias);
export const liveFolder = (alias = "tableFolders") => live(alias);

/**
 * How many bases a holder of roles reaches now, as access reads it: by a
 * role on a base or on one of its tables, a role that has ended left out,
 * and a base or a table in the trash. `holder` says whose a role is: a row
 * `r` of `attributions`, `gm` the membership of its group.
 */
export function basesReached(holder: RawBuilder<boolean>): RawBuilder<number> {
  return sql<number>`(
    select count(distinct b.id)::int
      from attributions r
      left join group_members gm on gm.group_id = r.group_id
      left join data_tables t on r.scope = 'table' and t.id = r.scope_id
      join bases b
        on b.id = case when r.scope = 'table' then t.base_id else r.scope_id end
     where ${holder}
       and r.scope in ('base', 'table')
       and (r.ends_at is null or r.ends_at > now())
       and b.deleted_at is null
       and (r.scope = 'base' or t.deleted_at is null)
  )`;
}

/** Names of a table's fields in the trash: new fields must not take them. */
export async function trashedColumnNames(
  db: Database,
  tableId: string,
): Promise<string[]> {
  const rows = await db
    .selectFrom("dataColumns")
    .select("name")
    .where("tableId", "=", tableId)
    .where("deletedAt", "is not", null)
    .execute();
  return rows.map((row) => row.name);
}

/** Names of a table's fields outside the trash. */
export async function liveColumnNames(
  db: Database,
  tableId: string,
): Promise<Set<string>> {
  const rows = await db
    .selectFrom("dataColumns")
    .select("name")
    .where("tableId", "=", tableId)
    .where(liveColumn())
    .execute();
  return new Set(rows.map((row) => row.name));
}
