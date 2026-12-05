/**
 * What leaves a base by a link or a feed, through the real router on a
 * migrated database: a view's links and a base's, listed to who may make
 * them and revoked by them, and a person's own feed of a calendar.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  errorCode,
  joinBase,
  plainBrowsers,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const NOWHERE = "00000000-0000-4000-8000-000000000001";

describe("the links and feeds of a base", () => {
  let world: BaseWorld;
  let editor: TestBrowser;
  let stranger: TestBrowser;
  let visitor: TestBrowser;
  let tableId = "";
  let gridId = "";
  let calendarId = "";

  beforeAll(async () => {
    world = await baseWorld("catalog_sharing", "Ledger");
    const browsers = plainBrowsers(() => world.db);
    const suffix = randomBytes(6).toString("hex");
    editor = browsers();
    const editorId = await signUpProved(editor, world.db, {
      email: `editor-${suffix}@example.org`,
      displayName: "Eddie Editor",
      password: PASSWORD,
    });
    await joinBase(world.db, {
      baseId: world.baseId,
      userId: editorId,
      role: "editor",
    });
    stranger = browsers();
    await signUpProved(stranger, world.db, {
      email: `stranger-${suffix}@example.org`,
      displayName: "Sam Stranger",
      password: PASSWORD,
    });
    visitor = browsers();
    tableId = (
      await world.owner.call().catalog.createTable({
        baseId: world.baseId,
        name: "Visits",
        columns: [
          { name: "title", label: "Title", fieldType: "text" },
          { name: "day", label: "Day", fieldType: "date" },
        ],
      })
    ).id;
    await world.owner.call().rows.insert({
      tableId,
      values: { title: "Audit", day: "2026-12-07" },
    });
    gridId = (
      await world.owner
        .call()
        .catalog.createView({ tableId, name: "Public", viewType: "grid" })
    ).id;
    calendarId = (
      await world.owner
        .call()
        .catalog.createView({ tableId, name: "Agenda", viewType: "calendar" })
    ).id;
    await world.owner.call().catalog.updateView({
      viewId: calendarId,
      config: { startColumn: "day" },
    });
  }, 120_000);

  afterAll(async () => {
    await world.close();
  });

  describe("a view's links", () => {
    it("lists them to who may publish the view, newest first, with what guards each", async () => {
      const open = await world.owner
        .call()
        .catalog.createShare({ viewId: gridId });
      const guarded = await world.owner.call().catalog.createShare({
        viewId: gridId,
        password: "a long passphrase",
        allowCopy: true,
      });
      const { shares } = await editor.call().catalog.shares({ viewId: gridId });
      expect(shares.slice(0, 2)).toMatchObject([
        {
          id: guarded.id,
          protected: true,
          allowCopy: true,
          revoked: false,
          createdBy: "Olive Owner",
        },
        { id: open.id, protected: false, allowCopy: false, revoked: false },
      ]);
    });

    it("is refused to a member who may not publish, and answered to a stranger as a view that is not there", async () => {
      expect(
        await errorCode(world.viewer.call().catalog.shares({ viewId: gridId })),
      ).toBe("access_denied");
      expect(
        await errorCode(stranger.call().catalog.shares({ viewId: gridId })),
      ).toBe("unknown_view");
      expect(
        await errorCode(stranger.call().catalog.shares({ viewId: NOWHERE })),
      ).toBe("unknown_view");
    });

    it("stops a revoked link at once, and lists it as revoked", async () => {
      const link = await world.owner
        .call()
        .catalog.createShare({ viewId: gridId });
      expect(
        (await visitor.call().share.rows({ token: link.token, limit: 10 }))
          .total,
      ).toBe(1);
      expect(
        await editor.call().catalog.revokeShare({ shareId: link.id }),
      ).toEqual({ ok: true });
      expect(
        await errorCode(
          visitor.call().share.rows({ token: link.token, limit: 10 }),
        ),
      ).toBe("unknown_share");
      const { shares } = await world.owner
        .call()
        .catalog.shares({ viewId: gridId });
      expect(shares.find((share) => share.id === link.id)?.revoked).toBe(true);
    });

    it("is not revoked by a member who may not publish, nor by a stranger, who is told no such link exists", async () => {
      const link = await world.owner
        .call()
        .catalog.createShare({ viewId: gridId });
      expect(
        await errorCode(
          world.viewer.call().catalog.revokeShare({ shareId: link.id }),
        ),
      ).toBe("access_denied");
      expect(
        await errorCode(
          stranger.call().catalog.revokeShare({ shareId: link.id }),
        ),
      ).toBe("no_row");
      expect(
        await errorCode(
          stranger.call().catalog.revokeShare({ shareId: NOWHERE }),
        ),
      ).toBe("no_row");
      expect(
        (await visitor.call().share.rows({ token: link.token, limit: 10 }))
          .total,
      ).toBe(1);
    });
  });

  describe("a base's links", () => {
    it("lists them to the base's managers, a revoked one marked", async () => {
      const kept = await world.owner.call().catalog.createBaseShare({
        baseId: world.baseId,
        password: "a long passphrase",
      });
      const dropped = await world.owner
        .call()
        .catalog.createBaseShare({ baseId: world.baseId });
      await world.owner.call().catalog.revokeShare({ shareId: dropped.id });
      const { shares } = await world.owner
        .call()
        .catalog.baseShares({ baseId: world.baseId });
      expect(shares).toHaveLength(2);
      expect(shares).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: kept.id,
            protected: true,
            revoked: false,
            createdBy: "Olive Owner",
          }),
          expect.objectContaining({ id: dropped.id, revoked: true }),
        ]),
      );
      expect(
        await errorCode(
          visitor.call().share.openBase({ token: dropped.token }),
        ),
      ).toBe("unknown_share");
    });

    it("are listed to nobody who does not manage the base", async () => {
      for (const who of [world.viewer, editor, stranger]) {
        expect(
          await errorCode(
            who.call().catalog.baseShares({ baseId: world.baseId }),
          ),
        ).toBe("access_denied");
      }
    });

    it("is not revoked by a member who may publish a view but not manage the base", async () => {
      const link = await world.owner
        .call()
        .catalog.createBaseShare({ baseId: world.baseId });
      expect(
        await errorCode(
          editor.call().catalog.revokeShare({ shareId: link.id }),
        ),
      ).toBe("access_denied");
      expect(
        (await visitor.call().share.openBase({ token: link.token })).locked,
      ).toBe(false);
    });
  });

  describe("a person's feed of a calendar", () => {
    it("is none until made, is the person's own, and is none again once revoked", async () => {
      expect(
        await world.owner.call().catalog.calendarFeed({ viewId: calendarId }),
      ).toEqual({ feed: null });
      const { url } = await world.owner
        .call()
        .catalog.renewCalendarFeed({ viewId: calendarId });
      expect(url).toMatch(/^https:\/\/grid\.example\.org\/ical\/agcal_/);
      const { feed } = await world.owner
        .call()
        .catalog.calendarFeed({ viewId: calendarId });
      expect(feed?.createdAt).toBeInstanceOf(Date);
      expect(feed?.lastUsedAt).toBeNull();
      // A viewer exports what they read: their feed is theirs to make.
      expect(
        await world.viewer.call().catalog.calendarFeed({ viewId: calendarId }),
      ).toEqual({ feed: null });
      await world.owner
        .call()
        .catalog.revokeCalendarFeed({ viewId: calendarId });
      expect(
        await world.owner.call().catalog.calendarFeed({ viewId: calendarId }),
      ).toEqual({ feed: null });
    });

    it("is asked of a calendar only, and answered to a stranger as a view that is not there", async () => {
      expect(
        await errorCode(
          world.owner.call().catalog.calendarFeed({ viewId: gridId }),
        ),
      ).toBe("invalid_view");
      const mine = await world.owner.call().catalog.createView({
        tableId,
        name: "My agenda",
        viewType: "calendar",
        personal: true,
      });
      expect(
        await errorCode(
          world.viewer.call().catalog.calendarFeed({ viewId: mine.id }),
        ),
      ).toBe("invalid_view");
      expect(
        await errorCode(
          stranger.call().catalog.calendarFeed({ viewId: calendarId }),
        ),
      ).toBe("unknown_view");
    });
  });
});
