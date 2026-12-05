/**
 * A table's webhooks through the real router on a migrated database, sent
 * by mail to a server on the loopback: a test sent and kept among its
 * deliveries, a failed delivery tried again, and a webhook deleted, each
 * by who manages the table's webhooks only.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import type { Env } from "../env.js";
import { fakeSmtp } from "../mail.test-helpers.js";
import { runDelivery } from "../outbound/deliveries.js";
import { webhookDestination } from "../webhooks.js";
import { type BaseWorld, baseWorld } from "./base-world.test-helpers.js";
import {
  browserFactory,
  errorCode,
  signedInBrowser,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const NOWHERE = "00000000-0000-4000-8000-000000000001";

describe("a table's webhooks", () => {
  let world: BaseWorld;
  let smtp: Awaited<ReturnType<typeof fakeSmtp>>;
  let owner: TestBrowser;
  let stranger: TestBrowser;
  let tableId = "";
  const suffix = randomBytes(6).toString("hex");
  const env = {
    AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
    PUBLIC_URL: "https://grid.example.org",
    SMTP_FROM: "grid@example.org",
  } as unknown as Env & { SMTP_HOST?: string; SMTP_PORT?: number };
  const mailOn = () => {
    env.SMTP_HOST = "127.0.0.1";
    env.SMTP_PORT = smtp.port;
  };
  const mailOff = () => {
    delete env.SMTP_HOST;
    delete env.SMTP_PORT;
  };

  /** A webhook that mails each event to its own address. */
  let made = 0;
  async function hook() {
    made += 1;
    const target = `hook-${String(made)}-${suffix}@example.org`;
    const { id } = await owner.call().catalog.createWebhook({
      tableId,
      kind: "smtp",
      target,
      events: ["insert"],
      name: `Hook ${String(made)}`,
    });
    return { id, target };
  }

  const deliveriesOf = async (webhookId: string) =>
    (await owner.call().catalog.webhookDeliveries({ webhookId })).deliveries;

  beforeAll(async () => {
    world = await baseWorld("catalog_webhooks", "Orders");
    smtp = await fakeSmtp();
    const browsers = browserFactory({
      db: () => world.db,
      env,
      hub: { closeUser: () => 0, closeAllBut: () => 0, closeSession: () => 0 },
    });
    owner = await signedInBrowser(browsers, world.db, world.ownerId);
    stranger = browsers();
    await signUpProved(stranger, world.db, {
      email: `stranger-${suffix}@example.org`,
      displayName: "Sam Stranger",
      password: "correct horse battery staple",
    });
    tableId = (
      await owner.call().catalog.createTable({
        baseId: world.baseId,
        name: "Orders",
        columns: [{ name: "ref", label: "Ref", fieldType: "text" }],
      })
    ).id;
  }, 120_000);

  afterAll(async () => {
    await smtp.close();
    await world.close();
  });

  describe("a test sent", () => {
    it("reaches the hook's address and is kept among its deliveries", async () => {
      const { id, target } = await hook();
      mailOn();
      expect(await owner.call().catalog.testWebhook({ webhookId: id })).toEqual(
        { ok: true, status: 250, error: null },
      );
      const mail = await smtp.next(target);
      expect(mail.data).toContain('"event": "test"');
      expect(await deliveriesOf(id)).toEqual([
        expect.objectContaining({
          event: "test",
          status: "success",
          responseStatus: 250,
          attempts: 1,
          retryable: false,
          error: null,
        }),
      ]);
    });

    it("says why it failed, and keeps what it sent to be tried again", async () => {
      const { id } = await hook();
      mailOff();
      expect(await owner.call().catalog.testWebhook({ webhookId: id })).toEqual(
        { ok: false, status: null, error: "Invalid email settings" },
      );
      expect(await deliveriesOf(id)).toEqual([
        expect.objectContaining({
          event: "test",
          status: "failed",
          error: "Invalid email settings",
          retryable: true,
        }),
      ]);
    });

    it("is sent by nobody who may not manage the table's webhooks, and a stranger is told no such webhook exists", async () => {
      const { id, target } = await hook();
      mailOn();
      expect(
        await errorCode(
          world.viewer.call().catalog.testWebhook({ webhookId: id }),
        ),
      ).toBe("access_denied");
      for (const webhookId of [id, NOWHERE]) {
        expect(
          await errorCode(stranger.call().catalog.testWebhook({ webhookId })),
        ).toBe("no_row");
      }
      expect(await deliveriesOf(id)).toEqual([]);
      expect(smtp.received.filter((mail) => mail.to.includes(target))).toEqual(
        [],
      );
    });
  });

  describe("its deliveries", () => {
    it("are listed newest first, as many as asked", async () => {
      const { id } = await hook();
      mailOff();
      await owner.call().catalog.testWebhook({ webhookId: id });
      mailOn();
      await owner.call().catalog.testWebhook({ webhookId: id });
      expect((await deliveriesOf(id)).map((item) => item.status)).toEqual([
        "success",
        "failed",
      ]);
      const { deliveries } = await owner
        .call()
        .catalog.webhookDeliveries({ webhookId: id, limit: 1 });
      expect(deliveries.map((item) => item.status)).toEqual(["success"]);
    });

    it("are listed to nobody who may not manage the table's webhooks, and a stranger is told no such webhook exists", async () => {
      const { id } = await hook();
      expect(
        await errorCode(
          world.viewer.call().catalog.webhookDeliveries({ webhookId: id }),
        ),
      ).toBe("access_denied");
      for (const webhookId of [id, NOWHERE]) {
        expect(
          await errorCode(
            stranger.call().catalog.webhookDeliveries({ webhookId }),
          ),
        ).toBe("no_row");
      }
    });
  });

  describe("a failed delivery tried again", () => {
    it("waits to be sent again, and is sent once the mail server answers", async () => {
      const { id, target } = await hook();
      mailOff();
      await owner.call().catalog.testWebhook({ webhookId: id });
      const [failed] = await deliveriesOf(id);
      if (!failed) throw new Error("no delivery");
      expect(
        await owner.call().catalog.retryDelivery({ deliveryId: failed.id }),
      ).toEqual({ ok: true });
      expect(await deliveriesOf(id)).toEqual([
        expect.objectContaining({
          id: failed.id,
          status: "pending",
          attempts: 0,
          finishedAt: null,
        }),
      ]);
      mailOn();
      await runDelivery(
        world.db,
        {
          webhook: webhookDestination({
            db: world.db,
            key: env.AUTH_ENCRYPTION_KEY,
            smtp: {
              SMTP_HOST: "127.0.0.1",
              SMTP_PORT: smtp.port,
              SMTP_FROM: "grid@example.org",
            },
            log: () => undefined,
          }),
        },
        failed.id,
      );
      expect((await smtp.next(target)).data).toContain('"event": "test"');
      expect(await deliveriesOf(id)).toEqual([
        expect.objectContaining({ id: failed.id, status: "success" }),
      ]);
    });

    it("is refused for a delivery that did not fail", async () => {
      const { id } = await hook();
      mailOn();
      await owner.call().catalog.testWebhook({ webhookId: id });
      const [sent] = await deliveriesOf(id);
      if (!sent) throw new Error("no delivery");
      expect(
        await errorCode(
          owner.call().catalog.retryDelivery({ deliveryId: sent.id }),
        ),
      ).toBe("invalid_delivery");
    });

    it("is refused to who may not manage the table's webhooks, and a stranger is told no such delivery exists", async () => {
      const { id } = await hook();
      mailOff();
      await owner.call().catalog.testWebhook({ webhookId: id });
      const [failed] = await deliveriesOf(id);
      if (!failed) throw new Error("no delivery");
      expect(
        await errorCode(
          world.viewer.call().catalog.retryDelivery({ deliveryId: failed.id }),
        ),
      ).toBe("access_denied");
      for (const deliveryId of [failed.id, NOWHERE]) {
        expect(
          await errorCode(
            stranger.call().catalog.retryDelivery({ deliveryId }),
          ),
        ).toBe("no_row");
      }
      expect((await deliveriesOf(id))[0]?.status).toBe("failed");
    });
  });

  describe("a webhook deleted", () => {
    it("leaves the table's list, with its deliveries", async () => {
      const { id } = await hook();
      mailOn();
      await owner.call().catalog.testWebhook({ webhookId: id });
      expect(
        await owner.call().catalog.deleteWebhook({ webhookId: id }),
      ).toEqual({ ok: true });
      const { webhooks } = await owner.call().catalog.webhooks({ tableId });
      expect(webhooks.map((item) => item.id)).not.toContain(id);
      expect(
        await errorCode(
          owner.call().catalog.webhookDeliveries({ webhookId: id }),
        ),
      ).toBe("no_row");
      expect(
        await world.db
          .selectFrom("deliveries")
          .select("id")
          .where("webhookId", "=", id)
          .execute(),
      ).toEqual([]);
      expect(
        await errorCode(owner.call().catalog.deleteWebhook({ webhookId: id })),
      ).toBe("no_row");
    });

    it("is kept when who asks may not manage the table's webhooks, and a stranger is told no such webhook exists", async () => {
      const { id } = await hook();
      expect(
        await errorCode(
          world.viewer.call().catalog.deleteWebhook({ webhookId: id }),
        ),
      ).toBe("access_denied");
      for (const webhookId of [id, NOWHERE]) {
        expect(
          await errorCode(stranger.call().catalog.deleteWebhook({ webhookId })),
        ).toBe("no_row");
      }
      const { webhooks } = await owner.call().catalog.webhooks({ tableId });
      expect(webhooks.map((item) => item.id)).toContain(id);
    });
  });
});
