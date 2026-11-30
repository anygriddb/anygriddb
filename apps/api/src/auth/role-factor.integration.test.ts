/**
 * Whoever holds a role of Administration has a second factor of their own,
 * an authenticator app or a passkey, before they work (ADR 0163), as an
 * administrator does: a code by email is none, nor is their provider's.
 */
import type { InstanceCaller } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import {
  enrollTotp,
  errorCode,
  plainBrowsers,
  signUpProved,
  type TestBrowser,
} from "../trpc/caller.test-helpers.js";
import { factorMethods } from "./access.js";
import { giveInstanceRole } from "./instance-roles.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const ROLES = [
  "support",
  "auditor",
  "account_manager",
  "source_manager",
] as const satisfies readonly InstanceCaller[];

describe("the second factor of a role of Administration", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  const browser = plainBrowsers(() => db);

  beforeAll(async () => {
    const created = await createTestDatabase("role-factor");
    db = created.db;
    close = created.close;
    admin = browser();
    await admin.signUpFirst({
      email: "admin@example.org",
      displayName: "Admin",
      password: PASSWORD,
    });
    await enrollTotp(admin);
    await admin.call().admin.stepUp({ password: PASSWORD });
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  const person = async (name: string) => {
    const page = browser();
    const id = await signUpProved(page, db, {
      email: `${name}@example.org`,
      displayName: name,
      password: PASSWORD,
    });
    return { page, id };
  };
  const addEmailFactor = (userId: string) =>
    db.insertInto("emailFactors").values({ userId }).execute();

  it.each(ROLES)(
    "is asked of %s, whatever the policy asks of others",
    async (role) => {
      const { page, id } = await person(role);
      expect((await page.call().session.current())?.mfaRequired).toBe(false);
      await giveInstanceRole(db, id, role);
      await admin.call().admin.updateSettings({ mfaScope: "admins" });
      try {
        expect((await page.call().session.current())?.mfaRequired).toBe(true);
        expect(await errorCode(page.call().catalog.list())).toBe(
          "mfa_enrollment_required",
        );
        // A code by email is no factor the policy counts for them.
        await addEmailFactor(id);
        expect((await page.call().session.current())?.mfaEnrolled).toBe(false);
        expect(await errorCode(page.call().catalog.list())).toBe(
          "mfa_enrollment_required",
        );
        expect(
          await errorCode(page.call().auth.email.begin({ password: PASSWORD })),
        ).toBe("email_factor_administrator");

        await enrollTotp(page);
        expect(await errorCode(page.call().catalog.list())).toBe("ok");
        const listed = await admin
          .call()
          .admin.users({ search: `${role}@`, mfa: true });
        expect(listed.users).toHaveLength(1);
      } finally {
        await admin.call().admin.updateSettings({ mfaScope: "owners" });
      }
    },
  );

  it("is not their provider's", async () => {
    const { page, id } = await person("provided");
    await db.deleteFrom("passwordHashes").where("userId", "=", id).execute();
    await admin.call().admin.updateSettings({ ssoMfa: "provider" });
    expect((await page.call().session.current())?.mfaRequired).toBe(false);
    await giveInstanceRole(db, id, "auditor");
    expect((await page.call().session.current())?.mfaRequired).toBe(true);
  });

  it.each([...ROLES, "administrator"] as const)(
    "still asks %s for the code by email they chose, until they have another",
    async (role) => {
      const { page, id } = await person(`chose-${role}`);
      await addEmailFactor(id);
      await giveInstanceRole(db, id, role);
      const signIn = () =>
        browser()
          .call()
          .auth.login({
            email: `chose-${role}@example.org`,
            password: PASSWORD,
          });
      // A password alone never opens the account.
      expect(await signIn()).toMatchObject({
        status: "mfa",
        methods: ["email"],
      });
      await enrollTotp(page);
      expect(await factorMethods(db, id)).toEqual(["totp"]);
      expect(await signIn()).toMatchObject({
        status: "mfa",
        methods: ["totp"],
      });
    },
  );

  it("is the policy's again once the role has ended", async () => {
    const { page, id } = await person("former");
    await addEmailFactor(id);
    await giveInstanceRole(db, id, "support");
    expect((await page.call().session.current())?.mfaEnrolled).toBe(false);
    await giveInstanceRole(db, id, "support", false);
    expect((await page.call().session.current())?.mfaEnrolled).toBe(true);
    expect((await page.call().session.current())?.mfaRequired).toBe(false);
  });
});
