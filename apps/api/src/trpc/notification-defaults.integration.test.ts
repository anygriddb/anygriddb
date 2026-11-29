/**
 * The instance's default channels of a person's notices (ADR 0123), set
 * from Administration: kept, held to the channels an event requires, and
 * written on the sign-in trail as every setting an administrator changes.
 */
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminBench } from "./admin-bench.test-helpers.js";
import type { TestBrowser } from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";

describe("the instance's default notifications", () => {
  const bench = adminBench("notification_defaults", PASSWORD);
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  let adminId = "";

  beforeAll(async () => {
    ({ db, close, admin, adminId } = await bench.start());
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  const changes = () =>
    db
      .selectFrom("authEvents")
      .select(["actorId", "method", "detail"])
      .where("action", "=", "settings_changed")
      .where("detail", "=", "notification_defaults")
      .execute();

  it("keeps an event's channels, and says who changed them on the sign-in trail", async () => {
    const saved = await admin.call().admin.notificationDefaults.set({
      event: "mention",
      channels: ["in_app"],
    });
    expect(saved.channels).toEqual(["in_app"]);
    expect(await changes()).toEqual([
      { actorId: adminId, method: "admin", detail: "notification_defaults" },
    ]);
  });

  it("keeps the mail of a safety notice, whatever is asked", async () => {
    const saved = await admin.call().admin.notificationDefaults.set({
      event: "password_changed",
      channels: [],
    });
    expect(saved.channels).toEqual(["email_immediate"]);
    expect(await changes()).toHaveLength(2);
  });
});
