/**
 * A notification channel refused changes nothing: not the channel, not
 * its schedules, not the sign-in trail. And one accepted is written whole.
 */
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminBench } from "../trpc/admin-bench.test-helpers.js";
import { errorCode, type TestBrowser } from "../trpc/caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const PING = "https://203.0.113.20/ping/5b1d0c42-beat";

describe("a channel refused, then accepted", () => {
  const bench = adminBench("notify_store", PASSWORD);
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  let adminId = "";

  const listed = async (id: string) =>
    (await admin.call().admin.notify.list()).find(
      (channel) => channel.id === id,
    );
  /** Changes of channels by the administrator, on the sign-in trail. */
  const channelChanges = async () =>
    Number(
      (
        await db
          .selectFrom("authEvents")
          .select((eb) => eb.fn.countAll<string>().as("count"))
          .where("action", "=", "settings_changed")
          .where("detail", "=", "notify")
          .where("actorId", "=", adminId)
          .executeTakeFirstOrThrow()
      ).count,
    );

  beforeAll(async () => {
    ({ db, close, admin, adminId } = await bench.start());
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("is not made when a schedule it watches is not one", async () => {
    const before = await channelChanges();
    expect(
      await errorCode(
        admin.call().admin.notify.create({
          provider: "healthchecks",
          name: "Made anyway",
          events: [],
          schedules: ["purge", "nope"],
          config: {},
          secrets: { pingUrl: PING },
        }),
      ),
    ).toBe("invalid_integration");
    expect(await admin.call().admin.notify.list()).toEqual([]);
    expect(
      await db.selectFrom("integrationSchedules").selectAll().execute(),
    ).toEqual([]);
    expect(await channelChanges()).toBe(before);
  });

  it("keeps its name and schedules when a change names a schedule that is not one", async () => {
    const beat = await admin.call().admin.notify.create({
      provider: "healthchecks",
      name: "Nightly beat",
      events: [],
      schedules: ["purge"],
      config: {},
      secrets: { pingUrl: PING },
    });
    const before = await channelChanges();
    expect(
      await errorCode(
        admin.call().admin.notify.update({
          id: beat.id,
          name: "Renamed",
          schedules: ["backup", "nope"],
        }),
      ),
    ).toBe("invalid_integration");
    expect(await listed(beat.id)).toMatchObject({
      name: "Nightly beat",
      schedules: ["purge"],
    });
    expect(await channelChanges()).toBe(before);

    const saved = await admin.call().admin.notify.update({
      id: beat.id,
      name: "Renamed",
      schedules: ["backup"],
    });
    expect(saved).toMatchObject({ name: "Renamed", schedules: ["backup"] });
    expect(await listed(beat.id)).toMatchObject({
      name: "Renamed",
      schedules: ["backup"],
    });
    expect(await channelChanges()).toBe(before + 1);
  });
});
