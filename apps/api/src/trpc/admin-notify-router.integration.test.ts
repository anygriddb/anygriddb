/**
 * Notification channels as Administration reads and changes them (ADR
 * 0092), and the instance's default notices read back (ADR 0123): what an
 * administrator is answered, that a secret saved never comes back, that
 * an auditor reads and changes nothing, and that anyone else is refused.
 */
import { randomUUID } from "node:crypto";
import {
  type AutomationTrigger,
  type InstanceEventType,
  NOTIFY_FAILURE_LIMIT,
  NOTIFY_PROVIDERS,
  PERSON_EVENT_CATALOG,
} from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptSecret } from "../auth/crypto.js";
import { giveInstanceRole } from "../auth/instance-roles.test-helpers.js";
import { adminBench } from "./admin-bench.test-helpers.js";
import {
  enrollTotp,
  errorCode,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const SECRET = "a-long-enough-secret";
/** A heartbeat's address is its secret: whoever has it can ping. */
const PING = "https://203.0.113.20/ping/0f3c9a7e-check";

describe("notification channels, in Administration", () => {
  const bench = adminBench("admin_notify", PASSWORD);
  const member = bench.browser();
  const auditor = bench.browser();
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin: TestBrowser;
  let adminId = "";
  let tableId = "";
  const webhook = (name: string, events: InstanceEventType[]) =>
    admin.call().admin.notify.create({
      provider: "webhook",
      name,
      events,
      config: { url: "https://203.0.113.10/hook" },
      secrets: { secret: SECRET },
    });
  const listed = async (id: string) =>
    (await admin.call().admin.notify.list()).find(
      (channel) => channel.id === id,
    );
  /** An account an administrator makes: a channel's `user.created`. */
  const newAccount = (who: string) =>
    admin.call().admin.createAccount({
      email: `${who}-${bench.suffix}@example.org`,
      displayName: who,
    });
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
  const automation = (
    name: string,
    enabled: boolean,
    trigger: AutomationTrigger,
  ) =>
    admin.call().automations.create({
      tableId,
      name,
      enabled,
      trigger,
      actions: [{ type: "create_record", tableId, values: { title: "tick" } }],
    });
  const daily: AutomationTrigger = {
    type: "schedule",
    every: "day",
    at: "02:00",
    timeZone: "UTC",
  };

  beforeAll(async () => {
    ({ db, close, admin, adminId } = await bench.start());
    await signUpProved(member, db, bench.account("member"));
    const auditorId = await signUpProved(auditor, db, bench.account("auditor"));
    await enrollTotp(auditor);
    await giveInstanceRole(db, auditorId, "auditor");
    const { id: baseId } = await admin
      .call()
      .catalog.createBase({ name: "Operations" });
    ({ id: tableId } = await admin.call().catalog.createTable({
      baseId,
      name: "Tallies",
      columns: [{ name: "title", label: "Title", fieldType: "text" }],
    }));
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("offers every tool a channel is made with, and none of the schemas it is checked by", async () => {
    const providers = await admin.call().admin.notify.providers();
    expect(providers.map((provider) => provider.id)).toEqual(
      NOTIFY_PROVIDERS.map((provider) => provider.id),
    );
    const hook = providers.find((provider) => provider.id === "webhook");
    expect(Object.keys(hook ?? {}).sort()).toEqual([
      "docsUrl",
      "family",
      "fields",
      "id",
      "label",
      "singleton",
      "subscribes",
    ]);
    expect(hook).toMatchObject({
      family: "channel",
      subscribes: true,
      singleton: false,
    });
    expect(hook?.fields).toContainEqual({
      key: "secret",
      kind: "secret",
      required: true,
      secret: true,
    });
  });

  it("says whether the environment sets the metrics token and the traces' collector, never what they are", async () => {
    expect(await admin.call().admin.notify.environment()).toEqual({
      metrics: false,
      traces: false,
    });
    bench.env.METRICS_TOKEN = "an-operator-metrics-token";
    bench.env.OTEL_EXPORTER_OTLP_ENDPOINT = "https://traces.example.org:4318";
    try {
      expect(await admin.call().admin.notify.environment()).toEqual({
        metrics: true,
        traces: true,
      });
    } finally {
      delete bench.env.METRICS_TOKEN;
      delete bench.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    }
  });

  it("offers the automations that run on a schedule, by name, and no other", async () => {
    const nightly = await automation("Nightly tally", true, daily);
    const hourly = await automation("Hourly sweep", true, {
      type: "schedule",
      every: "hour",
      at: "00:15",
      timeZone: "UTC",
    });
    await automation("Paused tally", false, daily);
    await automation("On a new row", true, { type: "row_created" });
    expect(await admin.call().admin.notify.schedules()).toEqual([
      { id: `automation:${hourly.id}`, name: "Hourly sweep" },
      { id: `automation:${nightly.id}`, name: "Nightly tally" },
    ]);
  });

  it("renames a channel and changes its events, keeping the secret a blank field leaves, never shown", async () => {
    const made = await webhook("Ops", ["job.failed"]);
    const saved = await admin.call().admin.notify.update({
      id: made.id,
      name: "Operations",
      events: ["job.failed", "user.created"],
      secrets: { secret: "" },
    });
    expect(saved).toMatchObject({
      name: "Operations",
      events: ["job.failed", "user.created"],
      secretsSet: ["secret"],
      config: { url: "https://203.0.113.10/hook" },
    });
    expect(await listed(made.id)).toMatchObject({
      name: "Operations",
      events: ["job.failed", "user.created"],
      secretsSet: ["secret"],
    });
    expect(JSON.stringify(saved)).not.toContain(SECRET);
    expect(
      JSON.stringify(await admin.call().admin.notify.list()),
    ).not.toContain(SECRET);
    const sealed = await db
      .selectFrom("instanceIntegrations")
      .select(["secretsCiphertext", "secretsNonce"])
      .where("id", "=", made.id)
      .executeTakeFirstOrThrow();
    if (!sealed.secretsCiphertext || !sealed.secretsNonce) {
      throw new Error("no secret sealed");
    }
    expect(
      JSON.parse(
        decryptSecret(
          sealed.secretsCiphertext,
          sealed.secretsNonce,
          bench.env.AUTH_ENCRYPTION_KEY,
          "notify",
        ),
      ),
    ).toEqual({ secret: SECRET });
  });

  it("links a heartbeat to the schedules it watches, its address kept secret", async () => {
    const nightly = (await admin.call().admin.notify.schedules()).find(
      (schedule) => schedule.name === "Nightly tally",
    );
    if (!nightly) throw new Error("no nightly schedule");
    const beat = await admin.call().admin.notify.create({
      provider: "healthchecks",
      name: "Nightly beat",
      events: [],
      config: {},
      secrets: { pingUrl: PING },
    });
    const saved = await admin.call().admin.notify.update({
      id: beat.id,
      schedules: ["purge", nightly.id],
    });
    expect(saved.schedules).toEqual(["purge", nightly.id]);
    expect(saved.secretsSet).toEqual(["pingUrl"]);
    expect([...((await listed(beat.id))?.schedules ?? [])].sort()).toEqual(
      ["purge", nightly.id].sort(),
    );
    expect(JSON.stringify(saved)).not.toContain(PING);
    expect(
      JSON.stringify(await admin.call().admin.notify.list()),
    ).not.toContain(PING);
  });

  it("refuses an address it may not reach, or a channel that is not there, and leaves the channel as it was", async () => {
    const made = await webhook("Edge", ["job.failed"]);
    for (const url of ["https://127.0.0.1/hook", "https://10.1.2.3/hook"]) {
      expect(
        await errorCode(
          admin.call().admin.notify.update({
            id: made.id,
            config: { url },
            secrets: { secret: "another-long-enough-secret" },
          }),
        ),
      ).toBe("invalid_notify_target");
    }
    expect((await listed(made.id))?.config).toEqual({
      url: "https://203.0.113.10/hook",
    });
    expect(
      await errorCode(
        admin.call().admin.notify.update({ id: randomUUID(), name: "Nobody" }),
      ),
    ).toBe("unknown_integration");
  });

  it("turns a channel off, which is then given nothing, and on again, each on the sign-in trail", async () => {
    const made = await webhook("Accounts", ["user.created"]);
    const before = await channelChanges();
    const off = await admin
      .call()
      .admin.notify.setEnabled({ id: made.id, enabled: false });
    expect(off).toMatchObject({ enabled: false, status: "disabled" });
    expect(await listed(made.id)).toMatchObject({
      enabled: false,
      status: "disabled",
    });
    await newAccount("while-off");
    expect(await admin.call().admin.notify.deliveries({ id: made.id })).toEqual(
      [],
    );
    const on = await admin
      .call()
      .admin.notify.setEnabled({ id: made.id, enabled: true });
    expect(on).toMatchObject({ enabled: true, status: "active" });
    const { userId } = await newAccount("while-on");
    expect(await admin.call().admin.notify.deliveries({ id: made.id })).toEqual(
      [expect.objectContaining({ event: "user.created", subject: userId })],
    );
    expect(await channelChanges()).toBe(before + 2);
    expect(
      await errorCode(
        admin
          .call()
          .admin.notify.setEnabled({ id: randomUUID(), enabled: false }),
      ),
    ).toBe("unknown_integration");
  });

  it("counts the channels paused by repeated failures, until one is turned on again", async () => {
    expect(await admin.call().admin.notify.failing()).toEqual({ count: 0 });
    const made = await webhook("Flaky", ["job.failed"]);
    // What the failures of its deliveries leave (`notify/dispatch.ts`).
    await db
      .updateTable("instanceIntegrations")
      .set({
        status: "error",
        consecutiveFailures: NOTIFY_FAILURE_LIMIT,
        lastError: "HTTP 500",
      })
      .where("id", "=", made.id)
      .execute();
    expect(await admin.call().admin.notify.failing()).toEqual({ count: 1 });
    const on = await admin
      .call()
      .admin.notify.setEnabled({ id: made.id, enabled: true });
    expect(on).toMatchObject({ status: "active", consecutiveFailures: 0 });
    expect(await admin.call().admin.notify.failing()).toEqual({ count: 0 });
  });

  it("lists what a channel was given to deliver, and nothing of another's", async () => {
    const accounts = await webhook("New accounts", ["user.created"]);
    const jobs = await webhook("Failed jobs", ["job.failed"]);
    const { userId } = await newAccount("delivered");
    expect(
      await admin.call().admin.notify.deliveries({ id: accounts.id }),
    ).toEqual([
      {
        id: expect.any(String),
        event: "user.created",
        subject: userId,
        status: "pending",
        attempts: 0,
        responseStatus: null,
        error: null,
        createdAt: expect.any(String),
        finishedAt: null,
      },
    ]);
    expect(await admin.call().admin.notify.deliveries({ id: jobs.id })).toEqual(
      [],
    );
    expect(
      await errorCode(
        admin.call().admin.notify.deliveries({ id: "not-a-channel" }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("shows each person's event with the catalogue's channels until an administrator sets the instance's own", async () => {
    const read = () => admin.call().admin.notificationDefaults.get();
    const before = await read();
    expect(before.events.map((event) => event.id)).toEqual(
      PERSON_EVENT_CATALOG.map((event) => event.id),
    );
    expect(before.events.find((event) => event.id === "mention")).toEqual({
      id: "mention",
      required: [],
      scoped: true,
      channels: ["in_app", "email_immediate"],
    });
    expect(
      before.events.find((event) => event.id === "password_changed"),
    ).toEqual({
      id: "password_changed",
      required: ["email_immediate"],
      scoped: false,
      channels: ["email_immediate"],
    });
    await admin.call().admin.notificationDefaults.set({
      event: "mention",
      channels: ["email_daily"],
    });
    const after = await read();
    expect(after.events.find((event) => event.id === "mention")).toEqual({
      id: "mention",
      required: [],
      scoped: true,
      channels: ["email_daily"],
    });
    expect(after.events.filter((event) => event.id !== "mention")).toEqual(
      before.events.filter((event) => event.id !== "mention"),
    );
  });

  it("lets an auditor read the channels' surroundings and change no channel", async () => {
    const made = await webhook("Audited", ["user.created"]);
    expect(await errorCode(auditor.call().admin.notify.providers())).toBe("ok");
    expect(await errorCode(auditor.call().admin.notify.environment())).toBe(
      "ok",
    );
    expect(await errorCode(auditor.call().admin.notify.schedules())).toBe("ok");
    expect(await auditor.call().admin.notify.failing()).toEqual({ count: 0 });
    expect(
      await auditor.call().admin.notify.deliveries({ id: made.id }),
    ).toEqual([]);
    expect(
      await errorCode(auditor.call().admin.notificationDefaults.get()),
    ).toBe("ok");
    expect(
      await errorCode(
        auditor.call().admin.notify.update({ id: made.id, name: "Taken" }),
      ),
    ).toBe("access_denied");
    expect(
      await errorCode(
        auditor.call().admin.notify.setEnabled({ id: made.id, enabled: false }),
      ),
    ).toBe("access_denied");
    expect(await listed(made.id)).toMatchObject({
      name: "Audited",
      enabled: true,
    });
  });

  it("answers someone who is not an administrator nothing, and changes nothing for them", async () => {
    const made = await webhook("Guarded", ["job.failed"]);
    const refused = [
      () => member.call().admin.notify.providers(),
      () => member.call().admin.notify.environment(),
      () => member.call().admin.notify.schedules(),
      () => member.call().admin.notify.failing(),
      () => member.call().admin.notify.deliveries({ id: made.id }),
      () => member.call().admin.notificationDefaults.get(),
      () => member.call().admin.notify.update({ id: made.id, name: "Taken" }),
      () =>
        member.call().admin.notify.setEnabled({ id: made.id, enabled: false }),
    ];
    for (const call of refused) {
      expect(await errorCode(call())).toBe("access_denied");
    }
    expect(await listed(made.id)).toMatchObject({
      name: "Guarded",
      enabled: true,
    });
  });
});
