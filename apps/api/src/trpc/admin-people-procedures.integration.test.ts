/**
 * What Administration reads and changes of people, through the real
 * router on a migrated database: an account's data on its page and its
 * file asked for (ROADMAP #32), what erasing it would take (ADR 0051), the
 * attributes the instance knows of a person (ADR 0142), and a local
 * group renamed (ADR 0070). Each is held to who may: an auditor reads,
 * an account manager keeps groups, support and a person outside
 * Administration are refused.
 */
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiToken } from "../auth/tokens.js";
import { withAudit } from "../data/audit-context.js";
import { ERASED_USER_ID } from "../data/erasure.js";
import { adminBench } from "./admin-bench.test-helpers.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const NOWHERE = "00000000-0000-4000-8000-00000000abcd";

describe("people, from Administration", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  let owner: TestBrowser;
  let rita: TestBrowser;
  let auditor: TestBrowser;
  let support: TestBrowser;
  let manager: TestBrowser;
  const ids = {
    admin: "",
    owner: "",
    rita: "",
    dora: "",
    base: "",
    table: "",
  };
  const { suffix, browser, account, start } = adminBench(
    "admin_people",
    PASSWORD,
  );

  beforeAll(async () => {
    const bench = await start();
    ({ db, close, admin } = bench);
    ids.admin = bench.adminId;
    owner = browser();
    ids.owner = await signUpProved(owner, db, account("owner"));
    await enrollTotp(owner);
    ids.base = (await owner.call().catalog.createBase({ name: "Clinic" })).id;
    ids.table = (
      await owner.call().catalog.createTable({
        baseId: ids.base,
        name: "Visits",
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      })
    ).id;
    rita = browser();
    ids.rita = await signUpProved(rita, db, account("rita"));
    await joinBase(db, { baseId: ids.base, userId: ids.rita, role: "editor" });
    ids.dora = await signUpProved(browser(), db, account("dora"));

    auditor = browser();
    const auditorId = await signUpProved(auditor, db, account("auditor"));
    await enrollTotp(auditor);
    await admin.call().admin.setAuditor({ userId: auditorId, auditor: true });
    support = browser();
    const supportId = await signUpProved(support, db, account("support"));
    await enrollTotp(support);
    await admin.call().admin.setSupport({ userId: supportId, support: true });
    await support.call().admin.stepUp({ password: PASSWORD });
    manager = browser();
    const managerId = await signUpProved(manager, db, account("manager"));
    await enrollTotp(manager);
    await admin.call().admin.setInstanceRole({
      userId: managerId,
      role: "account_manager",
      granted: true,
    });
    await manager.call().admin.stepUp({ password: PASSWORD });
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  describe("an account's data", () => {
    it("shows an account's writes and the account events it is the subject of, by base and table", async () => {
      await rita
        .call()
        .rows.insert({ tableId: ids.table, values: { title: "First" } });
      await rita
        .call()
        .rows.insert({ tableId: ids.table, values: { title: "Second" } });
      await createApiToken(db, ids.rita, "Script");
      await admin.call().admin.revokeTokens({ userId: ids.rita });

      const data = await admin.call().admin.accountData({ userId: ids.rita });
      // Two rows and the token she made.
      expect(data.writes).toBe(3);
      expect(data.comments).toBe(0);
      expect(
        data.recentWrites.filter((write) => write.action === "insert"),
      ).toMatchObject([
        { tableName: "Visits", baseName: "Clinic" },
        { tableName: "Visits", baseName: "Clinic" },
      ]);
      expect(data.accountEvents).toBe(data.recentAccount.length);
      expect(
        data.recentAccount.find((event) => event.action === "tokens_revoked"),
      ).toMatchObject({ asSubject: true, asAuthor: false, method: "admin" });
      // The same act is among the administrator's own, as its author.
      const own = await admin.call().admin.accountData({ userId: ids.admin });
      expect(
        own.recentAccount.find((event) => event.action === "tokens_revoked"),
      ).toMatchObject({ asSubject: false, asAuthor: true });
      expect(
        await auditor.call().admin.accountData({ userId: ids.rita }),
      ).toEqual(data);
    });

    it("refuses an account that is not there, the erased account, and whoever may not reach a whole account", async () => {
      expect(
        await errorCode(admin.call().admin.accountData({ userId: NOWHERE })),
      ).toBe("unknown_account");
      expect(
        await errorCode(
          admin.call().admin.accountData({ userId: ERASED_USER_ID }),
        ),
      ).toBe("invalid_account");
      for (const page of [support, manager, owner]) {
        expect(
          await errorCode(page.call().admin.accountData({ userId: ids.rita })),
        ).toBe("access_denied");
      }
    });

    it("queues the job that writes an account's file, for the administrator who asked", async () => {
      const { jobId } = await admin
        .call()
        .admin.exportAccountData({ userId: ids.rita });
      expect(await admin.call().jobs.get({ jobId })).toMatchObject({
        id: jobId,
        kind: "account_export",
        status: "queued",
      });
      expect(
        await db
          .selectFrom("jobs")
          .select(["userId", "input"])
          .where("id", "=", jobId)
          .executeTakeFirst(),
      ).toEqual({ userId: ids.admin, input: { userId: ids.rita } });
      // Rita does not see a job about her as hers.
      expect(await errorCode(rita.call().jobs.get({ jobId }))).toBe(
        "unknown_job",
      );
    });

    it("refuses the file of an account that is not there before any job is queued, and to whoever may not take it", async () => {
      const jobs = () =>
        db
          .selectFrom("jobs")
          .select("id")
          .where("kind", "=", "account_export")
          .execute();
      const before = await jobs();
      expect(
        await errorCode(
          admin.call().admin.exportAccountData({ userId: NOWHERE }),
        ),
      ).toBe("unknown_account");
      expect(
        await errorCode(
          admin.call().admin.exportAccountData({ userId: ERASED_USER_ID }),
        ),
      ).toBe("invalid_account");
      for (const page of [auditor, support, manager, owner]) {
        expect(
          await errorCode(
            page.call().admin.exportAccountData({ userId: ids.rita }),
          ),
        ).toBe("access_denied");
      }
      expect(await jobs()).toEqual(before);
    });
  });

  describe("what erasing an account would take", () => {
    it("names the live bases an account alone owns", async () => {
      expect(await admin.call().admin.eraseInfo({ userId: ids.owner })).toEqual(
        {
          email: account("owner").email,
          disabled: false,
          provisioned: false,
          soleOwnerBases: [{ id: ids.base, name: "Clinic" }],
        },
      );
      expect(
        await admin.call().admin.eraseInfo({ userId: ids.rita }),
      ).toMatchObject({ soleOwnerBases: [] });
      expect(
        await auditor.call().admin.eraseInfo({ userId: ids.owner }),
      ).toMatchObject({ soleOwnerBases: [{ id: ids.base }] });
    });

    it("says whether the account is disabled, and whether an identity provider keeps it", async () => {
      await admin
        .call()
        .admin.setDisabled({ userId: ids.dora, disabled: true });
      await db
        .updateTable("users")
        .set({ scimUserName: account("dora").email })
        .where("id", "=", ids.dora)
        .execute();
      expect(
        await admin.call().admin.eraseInfo({ userId: ids.dora }),
      ).toMatchObject({ disabled: true, provisioned: true });
    });

    it("refuses one's own account, the erased account, one that is not there, and whoever may not erase", async () => {
      for (const [userId, expected] of [
        [ids.admin, "invalid_account"],
        [ERASED_USER_ID, "invalid_account"],
        [NOWHERE, "unknown_account"],
      ] as const) {
        expect(await errorCode(admin.call().admin.eraseInfo({ userId }))).toBe(
          expected,
        );
      }
      for (const page of [support, manager, owner]) {
        expect(
          await errorCode(page.call().admin.eraseInfo({ userId: ids.rita })),
        ).toBe("access_denied");
      }
    });
  });

  describe("the attributes of a person", () => {
    beforeAll(async () => {
      await admin.call().admin.attributes.create({
        key: "ward",
        label: "Ward",
        scimField: null,
      });
      await admin.call().admin.attributes.create({
        key: "site",
        label: "Site",
        scimField: "division",
      });
      await admin.call().admin.attributes.setForAccount({
        userId: ids.rita,
        values: { ward: ["North"] },
      });
    });

    it("lists the catalogue by label, with how many accounts hold each", async () => {
      const listed = await admin.call().admin.attributes.list();
      expect(listed).toEqual({
        attributes: [
          { key: "site", label: "Site", scimField: "division", holders: 0 },
          { key: "ward", label: "Ward", scimField: null, holders: 1 },
        ],
      });
      expect(await auditor.call().admin.attributes.list()).toEqual(listed);
    });

    it("renames an attribute and binds it to a field of the identity provider, its holders' values kept", async () => {
      await admin.call().admin.attributes.update({
        key: "ward",
        label: "Care unit",
        scimField: "department",
      });
      expect((await admin.call().admin.attributes.list()).attributes).toEqual([
        {
          key: "ward",
          label: "Care unit",
          scimField: "department",
          holders: 1,
        },
        { key: "site", label: "Site", scimField: "division", holders: 0 },
      ]);
      expect(
        await admin.call().admin.attributes.ofAccount({ userId: ids.rita }),
      ).toEqual({ values: { ward: ["North"] } });
      const trail = await db
        .selectFrom("auditEvents")
        .select(["userId", "newValue"])
        .where("catalogTable", "=", "person_attributes")
        .where("oldValue", "is not", null)
        .where("newValue", "is not", null)
        .execute();
      expect(trail).toMatchObject([
        { userId: ids.admin, newValue: { key: "ward", label: "Care unit" } },
      ]);
    });

    it("refuses a label or a field another attribute holds, and an attribute that is not there", async () => {
      expect(
        await errorCode(
          admin.call().admin.attributes.update({
            key: "site",
            label: "care unit",
            scimField: "division",
          }),
        ),
      ).toBe("attribute_exists");
      expect(
        await errorCode(
          admin.call().admin.attributes.update({
            key: "site",
            label: "Site",
            scimField: "department",
          }),
        ),
      ).toBe("attribute_exists");
      expect(
        await errorCode(
          admin.call().admin.attributes.update({
            key: "branch",
            label: "Branch",
            scimField: null,
          }),
        ),
      ).toBe("unknown_attribute");
      expect(
        await errorCode(
          admin.call().admin.attributes.update({
            key: "Site!",
            label: "Site",
            scimField: null,
          }),
        ),
      ).toBe("BAD_REQUEST");
      expect(
        (await admin.call().admin.attributes.list()).attributes.find(
          (attribute) => attribute.key === "site",
        ),
      ).toEqual({
        key: "site",
        label: "Site",
        scimField: "division",
        holders: 0,
      });
    });

    it("is changed by whoever gives access alone, and read by nobody else but the auditor", async () => {
      for (const page of [auditor, support, manager, owner]) {
        expect(
          await errorCode(
            page.call().admin.attributes.update({
              key: "site",
              label: "Campus",
              scimField: null,
            }),
          ),
        ).toBe("access_denied");
      }
      for (const page of [support, manager, owner]) {
        expect(await errorCode(page.call().admin.attributes.list())).toBe(
          "access_denied",
        );
      }
      expect(
        (await admin.call().admin.attributes.list()).attributes.map(
          (attribute) => attribute.label,
        ),
      ).toEqual(["Care unit", "Site"]);
    });
  });

  describe("a local group", () => {
    let groupId = "";
    let otherId = "";
    let directoryId = "";

    beforeAll(async () => {
      groupId = (
        await admin.call().admin.groups.create({
          displayName: `Night shift ${suffix}`,
          description: "Nurses at night",
        })
      ).id;
      otherId = (
        await admin
          .call()
          .admin.groups.create({ displayName: `Day shift ${suffix}` })
      ).id;
      directoryId = (
        await withAudit(db, { userId: ids.admin, source: "scim" }, (tx) =>
          tx
            .insertInto("groups")
            .values({
              displayName: `Directory ${suffix}`,
              provider: "scim",
              externalId: `ext-${suffix}`,
            })
            .returning("id")
            .executeTakeFirstOrThrow(),
        )
      ).id;
    });

    it("is renamed and described again, by an administrator or an account manager", async () => {
      await admin.call().admin.groups.update({
        groupId,
        displayName: `Night team ${suffix}`,
        description: "From ten at night to six",
      });
      expect(await admin.call().admin.groups.get({ groupId })).toMatchObject({
        displayName: `Night team ${suffix}`,
        description: "From ten at night to six",
      });
      // An empty description is none.
      await manager.call().admin.groups.update({
        groupId,
        displayName: `Night crew ${suffix}`,
        description: "",
      });
      expect(await admin.call().admin.groups.get({ groupId })).toMatchObject({
        displayName: `Night crew ${suffix}`,
        description: null,
      });
    });

    it("refuses a name another group holds, a group the identity provider keeps, and one that is not there", async () => {
      const rename = (id: string, displayName: string) =>
        errorCode(
          admin.call().admin.groups.update({ groupId: id, displayName }),
        );
      expect(await rename(groupId, `day shift ${suffix}`)).toBe(
        "group_already_exists",
      );
      expect(await rename(directoryId, `Renamed ${suffix}`)).toBe(
        "group_provisioned",
      );
      expect(await rename(NOWHERE, `Nowhere ${suffix}`)).toBe("unknown_group");
      expect(await admin.call().admin.groups.get({ groupId })).toMatchObject({
        displayName: `Night crew ${suffix}`,
      });
      expect(
        await admin.call().admin.groups.get({ groupId: directoryId }),
      ).toMatchObject({ displayName: `Directory ${suffix}` });
      expect(
        await admin.call().admin.groups.get({ groupId: otherId }),
      ).toMatchObject({ displayName: `Day shift ${suffix}` });
    });

    it("is refused to whoever may not keep groups", async () => {
      for (const page of [auditor, support, owner]) {
        expect(
          await errorCode(
            page.call().admin.groups.update({
              groupId,
              displayName: `Taken over ${suffix}`,
            }),
          ),
        ).toBe("access_denied");
      }
      expect(await admin.call().admin.groups.get({ groupId })).toMatchObject({
        displayName: `Night crew ${suffix}`,
      });
    });
  });
});
