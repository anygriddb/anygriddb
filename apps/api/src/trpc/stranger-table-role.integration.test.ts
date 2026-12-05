/**
 * A role on a table is given to someone the base already counts, or to an
 * address through an invitation: never to any account by its id. Given
 * the id of an account that shares no base with them, a base's owner is
 * answered as for an id that names nothing, and learns nothing of it.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeSettings } from "../settings.js";
import { createTestDatabase } from "../test-database.js";
import {
  errorCode,
  plainBrowsers,
  signedInBrowser,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const STRANGER_EMAIL = `stranger-${suffix}@example.org`;

describe("a role on a table given by an account's id", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  const browsers = plainBrowsers(() => db);
  let maker = "";
  let stranger = "";
  let tableId = "";

  const asMaker = async () =>
    (await signedInBrowser(browsers, db, maker)).call();

  beforeAll(async () => {
    const created = await createTestDatabase("stranger_role");
    db = created.db;
    close = created.close;
    [maker, stranger] = (
      await db
        .insertInto("users")
        .values([
          { email: `maker-${suffix}@example.org`, displayName: "Maker" },
          { email: STRANGER_EMAIL, displayName: "Stranger" },
        ])
        .returning("id")
        .execute()
    ).map((row) => row.id) as [string, string];
    await writeSettings(db, maker, { mfaScope: "admins" });
    const page = await asMaker();
    const baseId = (await page.catalog.createBase({ name: "Own" })).id;
    tableId = (
      await page.catalog.createTable({
        baseId,
        name: "Own",
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      })
    ).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("answers for a stranger's id as for an id that names nothing", async () => {
    const page = await asMaker();
    const invented = await errorCode(
      page.catalog.setTableRole({
        tableId,
        userId: randomUUID(),
        role: "viewer",
      }),
    );
    const real = await errorCode(
      page.catalog.setTableRole({ tableId, userId: stranger, role: "viewer" }),
    );
    expect(invented).toBe("unknown_account");
    expect(real).toBe(invented);
  });

  it("never gives the stranger's address or name to the base's owner", async () => {
    const page = await asMaker();
    await errorCode(
      page.catalog.setTableRole({ tableId, userId: stranger, role: "viewer" }),
    );
    const answers = JSON.stringify([
      await page.catalog.tableAccess({ tableId }),
      await errorCode(
        page.catalog.viewAs({ tableId, userId: stranger, limit: 1 }),
      ),
      await page.catalog
        .viewAs({ tableId, userId: stranger, limit: 1 })
        .catch(() => null),
    ]);
    expect(answers).not.toContain(STRANGER_EMAIL);
    expect(answers).not.toContain("Stranger");
  });

  it("puts no base of the owner's in the stranger's list", async () => {
    const page = await asMaker();
    await errorCode(
      page.catalog.setTableRole({ tableId, userId: stranger, role: "viewer" }),
    );
    const theirs = await (
      await signedInBrowser(browsers, db, stranger)
    )
      .call()
      .catalog.list();
    expect(JSON.stringify(theirs)).not.toContain(tableId);
  });
});
