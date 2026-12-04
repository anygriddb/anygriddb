import { sql } from "kysely";
import type { AuditTx } from "./audit-context.js";

/**
 * One field added to a table at a time, from the move of the fields after
 * its place to its commit: the next waits, and then sees the field the
 * last one added. Two at once deadlocked on the rows they both moved, or
 * each missed the other's field and left two in one place. Taken first in
 * the transaction, before any row it locks.
 */
export async function lockColumnPositions(
  tx: AuditTx,
  tableId: string,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${`columns:${tableId}`}))`.execute(
    tx,
  );
}
