/**
 * A role's end from Administration, and a role of Administration that
 * ends (ADR 0147), through the real router on a migrated database: set
 * where Administration gives the role, refused on an owner's and an
 * administrator's, giving nothing once it has passed, removed as ended,
 * and on the sign-in trail.
 */
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAudit } from "../data/audit-context.js";
import { endRoles } from "../data/role-ends.js";
import { adminBench } from "./admin-bench.test-helpers.js";
import {
  errorCode,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const DAY = 86_400_000;
const tomorrow = () => new Date(Date.now() + DAY).toISOString();

describe("a role's end from Administration", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  let person: TestBrowser;
  const ids = { admin: "", person: "" };
  let baseId = "";
  const { suffix, browser, account, start } = adminBench(
    "role-ends-admin",
    PASSWORD,
  );
  const trail = (detail: string) =>
    db
      .selectFrom("authEvents")
      .select(["actorId"])
      .where("action", "=", "account_updated")
      .where("userId", "=", ids.person)
      .where("detail", "=", detail)
      .execute();
  /** Moves the end of the person's role of Administration into the past. */
  const pastEnd = (role: string) =>
    withAudit(db, { userId: ids.admin, source: "test" }, (tx) =>
      tx
        .updateTable("attributions")
        .set({ endsAt: new Date(Date.now() - 1_000) })
        .where("userId", "=", ids.person)
        .where("scope", "=", "instance")
        .where("instanceRole", "=", role)
        .execute(),
    );

  beforeAll(async () => {
    const bench = await start();
    ({ db, close, admin } = bench);
    ids.admin = bench.adminId;
    person = browser();
    ids.person = await signUpProved(person, db, account("person"));
    baseId = (await admin.call().catalog.createBase({ name: "Ward" })).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("sets a person's base role's end where Administration gives it", async () => {
    const api = admin.call().admin;
    await api.setBaseRole({ userId: ids.person, baseId, role: "viewer" });
    const until = tomorrow();
    expect(
      await errorCode(
        api.setBaseRoleEnd({ baseId, userId: ids.person, endsAt: until }),
      ),
    ).toBe("ok");
    const page = await api.account({ userId: ids.person });
    expect(page.bases).toEqual([
      expect.objectContaining({ id: baseId, endsAt: until, viaGroup: null }),
    ]);
    const overview = await api.baseOverview.get({ baseId });
    expect(
      overview.members.find((member) => member.userId === ids.person)?.endsAt,
    ).toBe(until);
    await api.setBaseRoleEnd({ baseId, userId: ids.person, endsAt: null });
    expect((await api.account({ userId: ids.person })).bases[0]?.endsAt).toBe(
      null,
    );
  });

  it("refuses an owner's end, a past one, and a base role nobody gave", async () => {
    const api = admin.call().admin;
    expect(
      await errorCode(
        api.setBaseRoleEnd({ baseId, userId: ids.admin, endsAt: tomorrow() }),
      ),
    ).toBe("owner_never_ends");
    expect(
      await errorCode(
        api.setBaseRoleEnd({
          baseId,
          userId: ids.person,
          endsAt: new Date(Date.now() - DAY).toISOString(),
        }),
      ),
    ).toBe("end_in_past");
    const other = (await admin.call().catalog.createBase({ name: "Lab" })).id;
    expect(
      await errorCode(
        api.setBaseRoleEnd({
          baseId: other,
          userId: ids.person,
          endsAt: tomorrow(),
        }),
      ),
    ).toBe("role_not_given");
    // Only who may give roles: the person holds no role of Administration.
    expect(
      await errorCode(
        person.call().admin.setBaseRoleEnd({
          baseId,
          userId: ids.person,
          endsAt: null,
        }),
      ),
    ).toBe("access_denied");
  });

  it("sets a group's base role's end, shown on the group's page", async () => {
    const api = admin.call().admin;
    const group = await api.groups.create({ displayName: `Night ${suffix}` });
    await api.groups.setBaseRole({ groupId: group.id, baseId, role: "viewer" });
    const until = tomorrow();
    await api.setBaseRoleEnd({ baseId, groupId: group.id, endsAt: until });
    const page = await api.groups.get({ groupId: group.id });
    expect(page.roles).toEqual([
      expect.objectContaining({ baseId, endsAt: until }),
    ]);
  });

  it("ends a role of Administration, on the sign-in trail once", async () => {
    const api = admin.call().admin;
    await api.setAuditor({ userId: ids.person, auditor: true });
    const until = tomorrow();
    const set = () =>
      api.setInstanceRoleEnd({
        userId: ids.person,
        role: "auditor",
        endsAt: until,
      });
    expect(await errorCode(set())).toBe("ok");
    // The same end again changes nothing, and says nothing.
    expect(await errorCode(set())).toBe("ok");
    expect(await trail("auditor_until")).toEqual([{ actorId: ids.admin }]);
    expect((await api.account({ userId: ids.person })).roleEnds).toEqual({
      auditor: until,
    });
    expect((await person.call().session.current())?.isAuditor).toBe(true);
    await api.setInstanceRoleEnd({
      userId: ids.person,
      role: "auditor",
      endsAt: null,
    });
    expect(await trail("auditor_no_end")).toEqual([{ actorId: ids.admin }]);
    expect((await api.account({ userId: ids.person })).roleEnds).toEqual({});
  });

  it("refuses an administrator's end, a past one, and a role not held", async () => {
    const api = admin.call().admin;
    expect(
      await errorCode(
        api.setInstanceRoleEnd({
          userId: ids.admin,
          role: "administrator",
          endsAt: tomorrow(),
        }),
      ),
    ).toBe("administrator_never_ends");
    expect(
      await errorCode(
        api.setInstanceRoleEnd({
          userId: ids.person,
          role: "auditor",
          endsAt: new Date(Date.now() - DAY).toISOString(),
        }),
      ),
    ).toBe("end_in_past");
    expect(
      await errorCode(
        api.setInstanceRoleEnd({
          userId: ids.person,
          role: "source_manager",
          endsAt: tomorrow(),
        }),
      ),
    ).toBe("role_not_given");
  });

  it("gives nothing past its end, then goes as ended on both trails", async () => {
    await admin.call().admin.setInstanceRoleEnd({
      userId: ids.person,
      role: "auditor",
      endsAt: tomorrow(),
    });
    await pastEnd("auditor");
    // At once, before the purge: the session and the account's page.
    expect((await person.call().session.current())?.isAuditor).toBe(false);
    expect(await errorCode(person.call().admin.users({}))).toBe(
      "access_denied",
    );
    const page = await admin.call().admin.account({ userId: ids.person });
    expect(page.isAuditor).toBe(false);
    expect(page.roleEnds).toEqual({});
    expect(await endRoles(db)).toBeGreaterThanOrEqual(1);
    const left = await db
      .selectFrom("attributions")
      .select("id")
      .where("userId", "=", ids.person)
      .where("scope", "=", "instance")
      .execute();
    expect(left).toEqual([]);
    expect(await trail("auditor_ended")).toEqual([{ actorId: ids.admin }]);
    const changed = await db
      .selectFrom("auditEvents")
      .select(["userId"])
      .where("catalogTable", "=", "attributions")
      .where("source", "=", "ended")
      .execute();
    expect(changed).toContainEqual({ userId: ids.admin });
  });

  it("says in the access report each role and when it ends, an ended one not", async () => {
    const api = admin.call().admin;
    const until = tomorrow();
    await api.setBaseRoleEnd({ baseId, userId: ids.person, endsAt: until });
    await api.setAuditor({ userId: ids.person, auditor: true });
    await api.setInstanceRoleEnd({
      userId: ids.person,
      role: "auditor",
      endsAt: until,
    });
    const gone = (await admin.call().catalog.createBase({ name: "Gone" })).id;
    await api.setBaseRole({ userId: ids.person, baseId: gone, role: "viewer" });
    await withAudit(db, { userId: ids.admin, source: "test" }, (tx) =>
      tx
        .updateTable("attributions")
        .set({ endsAt: new Date(Date.now() - 1_000) })
        .where("userId", "=", ids.person)
        .where("scopeId", "=", gone)
        .execute(),
    );
    const line = (await api.accessReport()).csv
      .split("\r\n")
      .find((row) => row.startsWith(account("person").email));
    expect(line).toContain(`Ward:viewer until ${until}`);
    expect(line).toContain(`auditor until ${until}`);
    expect(line).not.toContain("Gone:");
    await api.setAuditor({ userId: ids.person, auditor: false });
  });

  it("gives a role again anew, with no end, before its end is purged", async () => {
    const api = admin.call().admin;
    await api.setSupport({ userId: ids.person, support: true });
    await api.setInstanceRoleEnd({
      userId: ids.person,
      role: "support",
      endsAt: tomorrow(),
    });
    await pastEnd("support");
    expect((await person.call().session.current())?.isSupport).toBe(false);
    await api.setSupport({ userId: ids.person, support: true });
    expect((await person.call().session.current())?.isSupport).toBe(true);
    expect((await api.account({ userId: ids.person })).roleEnds).toEqual({});
    expect(await trail("support_granted")).toHaveLength(2);
  });
});
