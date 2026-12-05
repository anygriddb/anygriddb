/**
 * A person's pinned bases and tables, through the real router on a
 * migrated database: pinned once, taken off again, and only what the
 * person reads, a base reached through one of its tables included.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { giveOnTableOnly } from "../data/sharing.test-helpers.js";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  errorCode,
  plainBrowsers,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const PASSWORD = "correct horse battery staple";

describe("pinned bases and tables", () => {
  let world: BaseWorld;
  let db: Database;
  let viewer: TestBrowser;
  let tabled: TestBrowser;
  let stranger: TestBrowser;
  let baseId = "";
  let tableId = "";
  let otherTableId = "";

  const pins = async (page: TestBrowser) => {
    const listed = await page.call().shortcuts.list();
    return { bases: listed.pinnedBases, tables: listed.pinnedTables };
  };

  beforeAll(async () => {
    world = await baseWorld("shortcuts_router", "Library");
    ({ db, viewer, baseId } = world);
    const table = async (name: string) =>
      (
        await world.owner.call().catalog.createTable({
          baseId,
          name,
          columns: [{ name: "title", label: "Title", fieldType: "text" }],
        })
      ).id;
    tableId = await table("Books");
    otherTableId = await table("Loans");
    const browser = plainBrowsers(() => db);
    tabled = browser();
    const tabledId = await signUpProved(tabled, db, {
      email: `tabled-${suffix}@example.org`,
      displayName: "Tia Tabled",
      password: PASSWORD,
    });
    await giveOnTableOnly(db, world.ownerId, tableId, tabledId, "viewer");
    stranger = browser();
    await signUpProved(stranger, db, {
      email: `stranger-${suffix}@example.org`,
      displayName: "Sam Stranger",
      password: PASSWORD,
    });
  }, 120_000);

  afterAll(async () => {
    await world.close();
  });

  it("pins a base and a table once each, and takes them off again", async () => {
    for (let time = 0; time < 2; time += 1) {
      expect(
        await viewer.call().shortcuts.pin({ baseId, pinned: true }),
      ).toEqual({ ok: true });
    }
    await viewer.call().shortcuts.pin({ tableId, pinned: true });
    expect(await pins(viewer)).toEqual({ bases: [baseId], tables: [tableId] });

    await viewer.call().shortcuts.pin({ baseId, pinned: false });
    expect(await pins(viewer)).toEqual({ bases: [], tables: [tableId] });
    await viewer.call().shortcuts.pin({ tableId, pinned: false });
    expect(await pins(viewer)).toEqual({ bases: [], tables: [] });
  });

  it("pins the base of a table someone reads by a role on it, and no other table there", async () => {
    await tabled.call().shortcuts.pin({ baseId, pinned: true });
    await tabled.call().shortcuts.pin({ tableId, pinned: true });
    expect(
      await errorCode(
        tabled.call().shortcuts.pin({ tableId: otherTableId, pinned: true }),
      ),
    ).toBe("access_denied");
    expect(await pins(tabled)).toEqual({ bases: [baseId], tables: [tableId] });
  });

  it("pins nothing someone does not read", async () => {
    expect(
      await errorCode(stranger.call().shortcuts.pin({ baseId, pinned: true })),
    ).toBe("access_denied");
    expect(
      await errorCode(stranger.call().shortcuts.pin({ tableId, pinned: true })),
    ).toBe("access_denied");
    expect(
      await errorCode(
        plainBrowsers(() => db)()
          .call()
          .shortcuts.pin({ baseId, pinned: true }),
      ),
    ).toBe("UNAUTHORIZED");
    expect(await pins(stranger)).toEqual({ bases: [], tables: [] });
  });
});
