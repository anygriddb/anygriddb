/**
 * Someone with a role on one table of a base and none elsewhere in it, as
 * a role on the base given table by table and then narrowed leaves them.
 * A manager gives a table's role only to someone the base already reaches
 * (`setTableRole`), so a test that starts from an account the base does
 * not reach writes that role where the service writes it.
 */
import type { Database } from "@anygriddb/db";
import type { Role } from "@anygriddb/core";
import { withAudit } from "./audit-context.js";

export async function giveOnTableOnly(
  db: Database,
  actorId: string,
  tableId: string,
  userId: string,
  role: Role,
): Promise<void> {
  await withAudit(db, { userId: actorId, tableId, source: "web" }, (tx) =>
    tx
      .insertInto("attributions")
      .values({
        userId,
        role,
        scope: "table",
        scopeId: tableId,
        givenBy: actorId,
      })
      .execute(),
  );
}
