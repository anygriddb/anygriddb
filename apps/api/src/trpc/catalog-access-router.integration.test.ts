/**
 * Who is in a base, through the real router on a migrated database: the
 * people it reaches, the groups it gives a role to, and the invitations
 * still waiting, each listed to who may see it and taken back by who
 * manages it.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAudit } from "../data/audit-context.js";
import { insertBase } from "../data/schema-ops.js";
import { createInvitation, listInvitations } from "../data/sharing.js";
import { addLocalGroupMember, createLocalGroup } from "../scim/groups.js";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  errorCode,
  plainBrowsers,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";

describe("the people of a base", () => {
  let world: BaseWorld;
  let grace: TestBrowser;
  let tara: TestBrowser;
  let stranger: TestBrowser;
  let graceId = "";
  let taraId = "";
  let strangerId = "";
  let nightShift = "";
  const suffix = randomBytes(6).toString("hex");

  beforeAll(async () => {
    world = await baseWorld("catalog_access", "Clinic");
    const browsers = plainBrowsers(() => world.db);
    const person = async (name: string, displayName: string) => {
      const browser = browsers();
      const id = await signUpProved(browser, world.db, {
        email: `${name}-${suffix}@example.org`,
        displayName,
        password: PASSWORD,
      });
      return { browser, id };
    };
    ({ browser: grace, id: graceId } = await person("grace", "Grace Group"));
    ({ browser: tara, id: taraId } = await person("tara", "Tara Table"));
    ({ browser: stranger, id: strangerId } = await person(
      "stranger",
      "Sam Stranger",
    ));
    // Grace reads the base through a group, Tara one of its tables only.
    nightShift = (
      await createLocalGroup(world.db, world.ownerId, {
        displayName: `Night shift ${suffix}`,
        description: null,
      })
    ).id;
    await addLocalGroupMember(world.db, world.ownerId, {
      groupId: nightShift,
      userId: graceId,
    });
    await world.owner.call().catalog.setGroupRole({
      baseId: world.baseId,
      groupId: nightShift,
      role: "viewer",
    });
    const { id: tableId } = await world.owner.call().catalog.createTable({
      baseId: world.baseId,
      name: "Patients",
      columns: [{ name: "name", label: "Name", fieldType: "text" }],
    });
    await withAudit(world.db, { userId: world.ownerId }, (tx) =>
      tx
        .insertInto("attributions")
        .values({
          userId: taraId,
          role: "viewer",
          scope: "table",
          scopeId: tableId,
        })
        .execute(),
    );
  }, 120_000);

  afterAll(async () => {
    await world.close();
  });

  describe("its collaborators", () => {
    it("are everyone the base reaches, by a role on it, through a group, or on one of its tables", async () => {
      for (const who of [world.owner, world.viewer, grace, tara]) {
        const { users } = await who
          .call()
          .catalog.collaborators({ baseId: world.baseId });
        expect(users.map((user) => user.id).sort()).toEqual(
          [world.ownerId, world.viewerId, graceId, taraId].sort(),
        );
      }
    });

    it("are not told to someone the base does not reach", async () => {
      expect(
        await errorCode(
          stranger.call().catalog.collaborators({ baseId: world.baseId }),
        ),
      ).toBe("access_denied");
      const { users } = await world.owner
        .call()
        .catalog.collaborators({ baseId: world.baseId });
      expect(users.map((user) => user.id)).not.toContain(strangerId);
    });
  });

  describe("its groups", () => {
    it("lists the groups given a role, and every group that could be", async () => {
      const { id: dayShift } = await createLocalGroup(world.db, world.ownerId, {
        displayName: `Day shift ${suffix}`,
        description: null,
      });
      const before = await world.owner
        .call()
        .catalog.groupRoles({ baseId: world.baseId });
      expect(before.roles).toEqual([
        expect.objectContaining({
          groupId: nightShift,
          role: "viewer",
          members: 1,
          endsAt: null,
        }),
      ]);
      expect(before.groups).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: nightShift, members: 1 }),
          expect.objectContaining({ id: dayShift, members: 0 }),
        ]),
      );
      await world.owner.call().catalog.setGroupRole({
        baseId: world.baseId,
        groupId: dayShift,
        role: "editor",
      });
      const given = await world.owner
        .call()
        .catalog.groupRoles({ baseId: world.baseId });
      expect(
        given.roles.map((item) => [item.groupId, item.role]).sort(),
      ).toEqual(
        [
          [nightShift, "viewer"],
          [dayShift, "editor"],
        ].sort(),
      );
      await world.owner.call().catalog.setGroupRole({
        baseId: world.baseId,
        groupId: dayShift,
        role: null,
      });
      const taken = await world.owner
        .call()
        .catalog.groupRoles({ baseId: world.baseId });
      expect(taken.roles.map((item) => item.groupId)).toEqual([nightShift]);
    });

    it("are listed to nobody who may not manage the base's members", async () => {
      for (const who of [world.viewer, grace, stranger]) {
        expect(
          await errorCode(
            who.call().catalog.groupRoles({ baseId: world.baseId }),
          ),
        ).toBe("access_denied");
      }
    });
  });

  describe("its invitations", () => {
    it("lists the one waiting for an address, invited again or not", async () => {
      const address = `newcomer-${suffix}@example.org`;
      await world.owner.call().catalog.invite({
        baseId: world.baseId,
        email: address,
        role: "viewer",
      });
      await world.owner.call().catalog.invite({
        baseId: world.baseId,
        email: address.toUpperCase(),
        role: "editor",
      });
      const { invitations } = await world.owner
        .call()
        .catalog.invitations({ baseId: world.baseId });
      const waiting = invitations.filter((item) => item.email === address);
      expect(waiting).toEqual([
        expect.objectContaining({ email: address, role: "editor" }),
      ]);
      expect(Date.parse(waiting[0]?.expiresAt ?? "")).toBeGreaterThan(
        Date.now(),
      );
    });

    it("are listed to nobody who may not manage the base's members", async () => {
      for (const who of [world.viewer, tara, stranger]) {
        expect(
          await errorCode(
            who.call().catalog.invitations({ baseId: world.baseId }),
          ),
        ).toBe("access_denied");
      }
    });

    it("takes one back, which leaves the list", async () => {
      const address = `withdrawn-${suffix}@example.org`;
      await world.owner.call().catalog.invite({
        baseId: world.baseId,
        email: address,
        role: "viewer",
      });
      const listed = await world.owner
        .call()
        .catalog.invitations({ baseId: world.baseId });
      const invitation = listed.invitations.find(
        (item) => item.email === address,
      );
      if (!invitation) throw new Error("no invitation");
      expect(
        await world.owner.call().catalog.revokeInvitation({
          baseId: world.baseId,
          invitationId: invitation.id,
        }),
      ).toEqual({ ok: true });
      const after = await world.owner
        .call()
        .catalog.invitations({ baseId: world.baseId });
      expect(after.invitations.map((item) => item.id)).not.toContain(
        invitation.id,
      );
    });

    it("is not taken back by a member who may not manage members", async () => {
      const address = `kept-${suffix}@example.org`;
      await world.owner.call().catalog.invite({
        baseId: world.baseId,
        email: address,
        role: "viewer",
      });
      const invitation = (await listInvitations(world.db, world.baseId)).find(
        (item) => item.email === address,
      );
      if (!invitation) throw new Error("no invitation");
      for (const who of [world.viewer, stranger]) {
        expect(
          await errorCode(
            who.call().catalog.revokeInvitation({
              baseId: world.baseId,
              invitationId: invitation.id,
            }),
          ),
        ).toBe("access_denied");
      }
      expect(
        (await listInvitations(world.db, world.baseId)).map((item) => item.id),
      ).toContain(invitation.id);
    });

    it("takes back only an invitation of the base it names", async () => {
      // Another person's base, which the owner here does not manage.
      const elsewhere = (
        await insertBase(world.db, strangerId, { name: "Elsewhere" })
      ).id;
      await createInvitation(world.db, {
        baseId: elsewhere,
        email: `guest-${suffix}@example.org`,
        role: "viewer",
        invitedBy: strangerId,
      });
      const [theirs] = await listInvitations(world.db, elsewhere);
      if (!theirs) throw new Error("no invitation");
      await world.owner.call().catalog.revokeInvitation({
        baseId: world.baseId,
        invitationId: theirs.id,
      });
      expect(
        (await listInvitations(world.db, elsewhere)).map((item) => item.id),
      ).toEqual([theirs.id]);
    });
  });
});
