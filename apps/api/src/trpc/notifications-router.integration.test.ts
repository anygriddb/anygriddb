/**
 * A mute lifted on the notification settings, through the real router on
 * a migrated database: the settings no longer list it, what it silenced
 * reaches the person again, and no one lifts another's.
 */
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  errorCode,
  plainBrowsers,
  type TestBrowser,
} from "./caller.test-helpers.js";

describe("a mute lifted", () => {
  let world: BaseWorld;
  let db: Database;
  let owner: TestBrowser;
  let viewer: TestBrowser;
  let viewerId = "";
  let baseId = "";
  let tableId = "";
  let rowId = "";

  const mutes = async (page: TestBrowser) =>
    (await page.call().notifications.preferences()).mutes;

  /** The owner names the viewer in a comment on the row. */
  const mention = () =>
    owner.call().rows.addComment({
      tableId,
      rowId,
      body: `@[Vera Viewer](${viewerId}) can you check this?`,
    });

  const mentionsHeard = async () =>
    (
      await viewer.call().notifications.list({ limit: 50 })
    ).notifications.filter((item) => item.kind === "mention").length;

  beforeAll(async () => {
    world = await baseWorld("notifications_router", "Clinic");
    ({ db, owner, viewer, viewerId, baseId } = world);
    tableId = (
      await owner.call().catalog.createTable({
        baseId,
        name: "Visits",
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      })
    ).id;
    rowId = (
      await owner.call().rows.insert({ tableId, values: { title: "Monday" } })
    ).id;
  }, 120_000);

  afterAll(async () => {
    await world.close();
  });

  it("lifts one's own mute: the settings no longer list it, and mentions there reach again", async () => {
    await viewer.call().notifications.addMute({ baseId });
    await viewer.call().notifications.addMute({ baseId, tableId });
    const [onBase] = (await mutes(viewer)).filter(
      (item) => item.tableId === null,
    );
    await mention();
    expect(await mentionsHeard()).toBe(0);

    expect(
      await viewer.call().notifications.removeMute({ id: onBase?.id ?? "" }),
    ).toEqual({ ok: true });
    expect((await mutes(viewer)).map((item) => item.tableId)).toEqual([
      tableId,
    ]);
    // The table's own mute still holds.
    await mention();
    expect(await mentionsHeard()).toBe(0);

    const [onTable] = await mutes(viewer);
    await viewer.call().notifications.removeMute({ id: onTable?.id ?? "" });
    expect(await mutes(viewer)).toEqual([]);
    await mention();
    expect(await mentionsHeard()).toBe(1);
  });

  it("lifts no one else's mute, answering as for one's own", async () => {
    await owner.call().notifications.addMute({ baseId });
    const [theirs] = await mutes(owner);
    expect(
      await viewer.call().notifications.removeMute({ id: theirs?.id ?? "" }),
    ).toEqual({ ok: true });
    expect((await mutes(owner)).map((item) => item.id)).toEqual([theirs?.id]);
    expect(
      await errorCode(
        plainBrowsers(() => db)()
          .call()
          .notifications.removeMute({ id: theirs?.id ?? "" }),
      ),
    ).toBe("UNAUTHORIZED");
    expect((await mutes(owner)).map((item) => item.id)).toEqual([theirs?.id]);
  });
});
