/**
 * The lock of an address with no account (ADR 0158), against a real
 * database: counted where every process and every restart sees it, as an
 * account's lock is, and kept under a keyed digest of the address.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import { keyRing, type KeyRing } from "./key-ring.js";
import {
  countUnknownAddressFailure,
  purgeSignInFailures,
  unknownAddressLocked,
} from "./lockout.js";

const POLICY = { lockoutThreshold: 3, lockoutMinutes: 15 };
const AT = new Date("2026-01-10T08:00:00Z");
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

describe("the lock of an address with no account", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  const ring = keyRing(randomBytes(32));

  const fail = async (
    address: string,
    times: number,
    at: Date = AT,
    policy: { lockoutThreshold: number } = POLICY,
    keys: KeyRing = ring,
  ) => {
    for (let attempt = 0; attempt < times; attempt += 1) {
      await countUnknownAddressFailure(db, keys, address, policy, at);
    }
  };
  const locked = (
    address: string,
    at: Date = AT,
    policy: { lockoutMinutes: number } = POLICY,
    keys: KeyRing = ring,
  ) => unknownAddressLocked(db, keys, address, policy, at);

  beforeAll(async () => {
    const created = await createTestDatabase("address_lock");
    db = created.db;
    close = created.close;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  beforeEach(async () => {
    await db.deleteFrom("signInFailures").execute();
  });

  it("locks at the instance's count of failures, and not before", async () => {
    await fail("nobody@example.org", 2);
    expect(await locked("nobody@example.org")).toBe(false);
    await fail("nobody@example.org", 1);
    expect(await locked("nobody@example.org")).toBe(true);
    // The same address, however it is typed; no other.
    expect(await locked(" Nobody@Example.org ")).toBe(true);
    expect(await locked("someone@example.org")).toBe(false);
  });

  it("counts every failure of guesses that arrive together", async () => {
    await Promise.all(
      Array.from({ length: 3 }, () =>
        countUnknownAddressFailure(db, ring, "nobody@example.org", POLICY, AT),
      ),
    );
    expect(await locked("nobody@example.org")).toBe(true);
  });

  it("keeps the address as a keyed digest, never in clear", async () => {
    await fail("nobody@example.org", 1);
    const rows = await db.selectFrom("signInFailures").selectAll().execute();
    expect(rows).toHaveLength(1);
    const digest = rows[0]?.addressDigest ?? Buffer.alloc(0);
    expect(digest).toHaveLength(32);
    expect(digest.toString("latin1")).not.toContain("nobody");
    // Not a bare digest anyone could compute from a list of addresses.
    expect(
      digest.equals(createHash("sha256").update("nobody@example.org").digest()),
    ).toBe(false);
    // Another instance's key gives another digest.
    expect(
      await locked("nobody@example.org", AT, POLICY, keyRing(randomBytes(32))),
    ).toBe(false);
  });

  it("lasts as the instance says, then starts its count over", async () => {
    await fail("nobody@example.org", 3);
    expect(await locked("nobody@example.org", later(14))).toBe(true);
    expect(await locked("nobody@example.org", later(15))).toBe(false);
    // Two more failures are not three: the count began again.
    await fail("nobody@example.org", 2, later(16));
    expect(await locked("nobody@example.org", later(16))).toBe(false);
  });

  it("stays where a lock waits for an administrator", async () => {
    const forever = { lockoutThreshold: 3, lockoutMinutes: 0 };
    await fail("nobody@example.org", 3, AT, forever);
    expect(await locked("nobody@example.org", later(100_000), forever)).toBe(
      true,
    );
    expect(
      await purgeSignInFailures(
        db,
        { lockoutMinutes: 0, authRetentionDays: 180 },
        later(100_000),
      ),
    ).toBe(0);
  });

  it("holds a lock counted under the key before a rotation", async () => {
    const before = randomBytes(32);
    const old = keyRing(before, "a");
    await fail("nobody@example.org", 3, AT, POLICY, old);
    const rotated: KeyRing = {
      currentId: "b",
      masters: new Map([
        ["b", randomBytes(32)],
        ["a", before],
      ]),
    };
    expect(await locked("nobody@example.org", AT, POLICY, rotated)).toBe(true);
  });

  it("purges the locks that ran out and the counts nobody added to", async () => {
    const policy = { lockoutMinutes: 15, authRetentionDays: 180 };
    await fail("ran-out@example.org", 3, AT);
    await fail("still@example.org", 3, later(10));
    await fail("old@example.org", 1, AT);
    await fail("recent@example.org", 1, later(10));
    // Twenty minutes on: the first lock ran out, the second has not.
    expect(await purgeSignInFailures(db, policy, later(20))).toBe(1);
    expect(await locked("still@example.org", later(20))).toBe(true);
    // Past the sign-in trail's retention, a count nobody added to goes.
    const months = later(181 * 24 * 60);
    expect(await purgeSignInFailures(db, policy, months)).toBe(3);
    expect(await db.selectFrom("signInFailures").selectAll().execute()).toEqual(
      [],
    );
  });
});
