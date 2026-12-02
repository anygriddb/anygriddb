/**
 * A base keeps an owner through a group's changes too: a member taken
 * out, the group's role changed or taken back, the group deleted, each is
 * refused when it would leave a base that had an owner with none, and
 * done when someone else still owns it. An owner whose account is
 * disabled owns it for nobody.
 */
import { holdersOf } from "../data/attributions.js";
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import {
  revokeMember,
  setMemberRole,
  soleOwnerBases,
} from "../data/members.js";
import { insertBase } from "../data/schema-ops.js";
import type { Env } from "../env.js";
import { createTestDatabase } from "../test-database.js";
import { browserFactory, signUpProved } from "../trpc/caller.test-helpers.js";
import {
  addLocalGroupMember,
  createLocalGroup,
  deleteLocalGroup,
  removeLocalGroupMember,
  setGroupRole,
} from "./groups.js";

const suffix = randomBytes(4).toString("hex");
const PASSWORD = "correct horse battery staple";

describe("a base's last owner, through a group", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let adminId = "";
  let personId = "";
  let baseId = "";
  let groupId = "";

  /** Who owns the base, by a role of their own or a group's. */
  async function owners(): Promise<string[]> {
    return (await holdersOf(db, { baseId }, "base.manage")).sort();
  }

  beforeAll(async () => {
    const created = await createTestDatabase("group_owner");
    db = created.db;
    close = created.close;
    const browser = browserFactory({
      db: () => db,
      env: {
        AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
        PUBLIC_URL: "https://grid.example.org",
      } as unknown as Env,
      hub: { closeUser: () => 0, closeAllBut: () => 0, closeSession: () => 0 },
    });
    // Two accounts: the group's functions take who acts, not a session.
    [adminId, personId] = await Promise.all(
      ["ada", "bea"].map((name) =>
        signUpProved(browser(), db, {
          email: `${name}-${suffix}@example.org`,
          displayName: name,
          password: PASSWORD,
        }),
      ),
    ).then(([ada = "", bea = ""]) => [ada, bea]);
    baseId = (await insertBase(db, adminId, { name: `Ledger ${suffix}` })).id;
    groupId = (
      await createLocalGroup(db, adminId, {
        displayName: `Keepers ${suffix}`,
        description: null,
      })
    ).id;
    await setGroupRole(db, adminId, { baseId, groupId, role: "owner" });
    await addLocalGroupMember(db, adminId, { groupId, userId: personId });
    // Ada steps down: Bea owns the base through the group alone.
    await setMemberRole(db, adminId, {
      baseId,
      userId: adminId,
      role: "editor",
    });
    expect(await owners()).toEqual([personId]);
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("refuses every change to the group that would leave the base with no owner", async () => {
    const refused = { code: "invalid_owner" };
    await expect(
      removeLocalGroupMember(db, adminId, { groupId, userId: personId }),
    ).rejects.toMatchObject(refused);
    await expect(
      setGroupRole(db, adminId, { baseId, groupId, role: "editor" }),
    ).rejects.toMatchObject(refused);
    await expect(
      setGroupRole(db, adminId, { baseId, groupId, role: null }),
    ).rejects.toMatchObject(refused);
    await expect(deleteLocalGroup(db, adminId, groupId)).rejects.toMatchObject(
      refused,
    );
    // Nothing of any of them was kept.
    expect(await owners()).toEqual([personId]);
  });

  it("does them once someone else owns the base", async () => {
    await setMemberRole(db, adminId, {
      baseId,
      userId: adminId,
      role: "owner",
    });
    await removeLocalGroupMember(db, adminId, { groupId, userId: personId });
    await setGroupRole(db, adminId, { baseId, groupId, role: "editor" });
    await deleteLocalGroup(db, adminId, groupId);
    expect(await owners()).toEqual([adminId]);
  });

  it("counts no disabled account as an owner, by its own role or a group's", async () => {
    const refused = { code: "invalid_owner" };
    const disabled = (when: Date | null) =>
      db
        .updateTable("users")
        .set({ disabledAt: when, disabledReason: when ? "admin" : null })
        .where("id", "=", personId)
        .execute();
    // Bea owns the base beside Ada, then leaves: her account is disabled.
    await setMemberRole(db, adminId, {
      baseId,
      userId: personId,
      role: "owner",
    });
    await disabled(new Date());
    // Ada is the only owner who can still sign in: she cannot step down,
    // and her account's erasure would hand the base over.
    await expect(
      setMemberRole(db, adminId, { baseId, userId: adminId, role: "editor" }),
    ).rejects.toMatchObject(refused);
    expect((await soleOwnerBases(db, adminId)).map((base) => base.id)).toEqual([
      baseId,
    ]);
    // Nor through a group: Ada owning the base by a group alone, once Bea
    // has left, the group cannot let her go.
    await disabled(null);
    const stewards = (
      await createLocalGroup(db, adminId, {
        displayName: `Stewards ${suffix}`,
        description: null,
      })
    ).id;
    await setGroupRole(db, adminId, {
      baseId,
      groupId: stewards,
      role: "owner",
    });
    await addLocalGroupMember(db, adminId, {
      groupId: stewards,
      userId: adminId,
    });
    await setMemberRole(db, adminId, {
      baseId,
      userId: adminId,
      role: "editor",
    });
    await disabled(new Date());
    await expect(
      removeLocalGroupMember(db, adminId, {
        groupId: stewards,
        userId: adminId,
      }),
    ).rejects.toMatchObject(refused);
    // A disabled owner's role goes while someone else owns the base.
    await revokeMember(db, adminId, { baseId, userId: personId });
    expect(await owners()).toEqual([adminId]);
  });
});
