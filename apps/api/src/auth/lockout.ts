/**
 * Locking an account after failed passwords and codes (ADR 0043). The
 * count is per account, so many addresses guessing one account meet the
 * same limit the per-address rate limit cannot see. A lock lasts as the
 * instance says, from `locked_at`: the policy applies to locks already
 * there. Single sign-on is the identity provider's business, and is not
 * locked; its second step here is.
 */
import { isAdminOf } from "./instance-roles.js";
import { AppError, type InstanceSettings, lockState } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { signatures, type KeyRing } from "./key-ring.js";
import { recordAuthEvent } from "./auth-events.js";

export type LockedAccount = {
  id: string;
  isAdmin: boolean;
  lockedAt: Date | null;
};

/**
 * Whether the account is locked now, and until when (null: until an
 * administrator unlocks it). A lock that has run out is cleared, and the
 * count starts over.
 */
export async function currentLock(
  db: Database,
  account: LockedAccount,
  policy: Pick<InstanceSettings, "lockoutMinutes">,
): Promise<{ locked: false } | { locked: true; until: Date | null }> {
  const state = lockState(account.lockedAt, policy, account.isAdmin);
  if (!state.locked && account.lockedAt) {
    await db
      .updateTable("users")
      .set({ failedSignIns: 0, lockedAt: null })
      .where("id", "=", account.id)
      .where("lockedAt", "=", account.lockedAt)
      .execute();
  }
  return state;
}

/** Reads an account's lock by id; an unknown account is not locked. */
export async function lockOf(
  db: Database,
  userId: string,
  policy: Pick<InstanceSettings, "lockoutMinutes">,
): Promise<{ locked: false } | { locked: true; until: Date | null }> {
  const account = await db
    .selectFrom("users")
    .select(["id", isAdminOf("users.id").as("isAdmin"), "lockedAt"])
    .where("id", "=", userId)
    .executeTakeFirst();
  return account ? currentLock(db, account, policy) : { locked: false };
}

/**
 * One more failure. Returns true when this one locked the account, which
 * the trail then keeps.
 */
export async function countFailure(
  db: Database,
  userId: string,
  policy: Pick<InstanceSettings, "lockoutThreshold">,
  ip?: string,
): Promise<boolean> {
  const locked = await db.transaction().execute(async (tx) => {
    const row = await tx
      .selectFrom("users")
      .select(["failedSignIns", "lockedAt"])
      .where("id", "=", userId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) return false;
    const failed = row.failedSignIns + 1;
    const lock = row.lockedAt === null && failed >= policy.lockoutThreshold;
    await tx
      .updateTable("users")
      .set(
        lock
          ? { failedSignIns: failed, lockedAt: new Date() }
          : { failedSignIns: failed },
      )
      .where("id", "=", userId)
      .execute();
    return lock;
  });
  if (locked) {
    await recordAuthEvent(db, { action: "account_locked", userId, ip });
    const { emitInstanceEvent } = await import("../notify/dispatch.js");
    await emitInstanceEvent(db, () => undefined, {
      type: "auth.login_failed_burst",
      subject: userId,
      fields: {},
    });
  }
  return locked;
}

/** A success, or a new password: the count starts over. */
export async function clearFailures(
  db: Database,
  userId: string,
): Promise<void> {
  await db
    .updateTable("users")
    .set({ failedSignIns: 0, lockedAt: null })
    .where("id", "=", userId)
    .where((eb) =>
      eb.or([eb("failedSignIns", ">", 0), eb("lockedAt", "is not", null)]),
    )
    .execute();
}

/** An administrator lifts a lock; the trail names them. */
export async function unlockAccount(
  db: Database,
  actorId: string,
  userId: string,
): Promise<void> {
  const updated = await db
    .updateTable("users")
    .set({ failedSignIns: 0, lockedAt: null })
    .where("id", "=", userId)
    .returning("id")
    .executeTakeFirst();
  if (!updated) throw new AppError("unknown_account");
  await recordAuthEvent(db, {
    action: "account_unlocked",
    userId,
    actorId,
    method: "admin",
    detail: "admin_unlock",
  });
}

/**
 * The lock of an address that has no account to lock (ADR 0158). A known
 * account answers `account_locked` once its failures reach the instance's
 * count, and an address that never did told, by that alone, that it has
 * none. So its failures are counted too, by the same policy, in
 * `sign_in_failures`: every process of the instance and every restart
 * sees them, as an account's are on its row. The address is kept as a
 * keyed digest, never in clear.
 */
const ADDRESS_USE = "sign-in-address" as const;

/** The digests an address is kept under: the current key's first. */
function addressDigests(ring: KeyRing, address: string): Buffer[] {
  return signatures(ring, ADDRESS_USE, address.trim().toLowerCase());
}

/**
 * Whether an address with no account is locked now, as an account would
 * be. A lock that has run out is forgotten, and the count starts over. A
 * lock counted under an earlier key still holds.
 */
export async function unknownAddressLocked(
  db: Database,
  ring: KeyRing,
  address: string,
  policy: Pick<InstanceSettings, "lockoutMinutes">,
  now: Date = new Date(),
): Promise<boolean> {
  const digests = addressDigests(ring, address);
  const kept = await db
    .selectFrom("signInFailures")
    .select("lockedAt")
    .where("addressDigest", "in", digests)
    .where("lockedAt", "is not", null)
    .orderBy("lockedAt", "desc")
    .executeTakeFirst();
  if (!kept?.lockedAt) return false;
  if (lockState(kept.lockedAt, policy, false, now).locked) return true;
  await db
    .deleteFrom("signInFailures")
    .where("addressDigest", "in", digests)
    .where("lockedAt", "<=", kept.lockedAt)
    .execute();
  return false;
}

/**
 * One more failure on an address with no account, counted in one
 * statement: two processes counting at once count two.
 */
export async function countUnknownAddressFailure(
  db: Database,
  ring: KeyRing,
  address: string,
  policy: Pick<InstanceSettings, "lockoutThreshold">,
  now: Date = new Date(),
): Promise<void> {
  const [digest] = addressDigests(ring, address);
  if (!digest) return;
  const threshold = policy.lockoutThreshold;
  await db
    .insertInto("signInFailures")
    .values({
      addressDigest: digest,
      failed: 1,
      lockedAt: threshold <= 1 ? now : null,
      updatedAt: now,
    })
    .onConflict((conflict) =>
      conflict.column("addressDigest").doUpdateSet((eb) => ({
        failed: eb("signInFailures.failed", "+", 1),
        lockedAt: sql<Date | null>`coalesce(${eb.ref("signInFailures.lockedAt")}, case when ${eb.ref("signInFailures.failed")} + 1 >= ${threshold} then ${now}::timestamptz end)`,
        updatedAt: now,
      })),
    )
    .execute();
}

/**
 * The hourly purge: the locks that have run out, and the counts nobody
 * added to for as long as the sign-in trail keeps its events, which say
 * as much. A lock that waits for an administrator stays, as an account's.
 */
export async function purgeSignInFailures(
  db: Database,
  policy: Pick<InstanceSettings, "lockoutMinutes" | "authRetentionDays">,
  now: Date = new Date(),
): Promise<number> {
  const ran = new Date(now.getTime() - policy.lockoutMinutes * 60_000);
  const idle = new Date(now.getTime() - policy.authRetentionDays * 86_400_000);
  const removed = await db
    .deleteFrom("signInFailures")
    .where((eb) =>
      eb.or([
        eb.and([eb("lockedAt", "is", null), eb("updatedAt", "<", idle)]),
        ...(policy.lockoutMinutes > 0 ? [eb("lockedAt", "<=", ran)] : []),
      ]),
    )
    .executeTakeFirst();
  return Number(removed.numDeletedRows);
}
