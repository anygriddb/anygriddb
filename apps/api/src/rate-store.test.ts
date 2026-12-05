import type { Database, DB } from "@anygriddb/db";
import Fastify from "fastify";
import { Kysely, PostgresDialect } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS, registerRateLimit } from "./rate-limit.js";
import { rateStoreIn } from "./rate-store.js";
import { unaskedDatabase } from "./unasked-database.test-helpers.js";

/** A database whose connections are all taken: what asks it waits. */
function busyDatabase(): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool: () => new Promise(() => undefined) }),
  });
}

describe("requests PostgreSQL cannot count", () => {
  // A window is a minute of the clock's: requests that cross one are
  // counted again from nothing, as designed. Each test starts as one
  // begins, the clock then running as it does.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-01-05T09:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function server(counting: Database, warned: unknown[] = []) {
    const app = Fastify();
    await registerRateLimit(app, {
      store: rateStoreIn(counting, {
        warn: (error) => {
          warned.push(error);
        },
        waitMs: 5,
      }),
      prune: () => Promise.resolve(),
      values: () => Promise.resolve({}),
    });
    app.post("/trpc/auth.login", () => ({ ok: true }));
    app.post("/api/client-errors", () => ({ ok: true }));
    await app.ready();
    const send = async (url: string, remoteAddress: string) =>
      (await app.inject({ method: "POST", url, remoteAddress })).statusCode;
    return { app, send };
  }

  it.each([
    ["refuses to count", unaskedDatabase],
    ["is too busy to", busyDatabase],
  ])("are held to their limits when it %s", async (_how, counting) => {
    // A count starts again at each window of the clock: every request of
    // this test falls in one, however slowly it runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-05T10:00:00.000Z"));
    const warned: unknown[] = [];
    const { app, send } = await server(counting(), warned);
    try {
      // Within the limit, people still sign in: none is refused for want
      // of a count.
      for (let sent = 0; sent < RATE_LIMITS.auth; sent += 1) {
        expect(await send("/trpc/auth.login", "203.0.113.40")).toBe(200);
      }
      expect(await send("/trpc/auth.login", "203.0.113.40")).toBe(429);
      // Another address, and another kind of request, are other counts.
      expect(await send("/trpc/auth.login", "203.0.113.41")).toBe(200);
      for (let sent = 0; sent < RATE_LIMITS.report; sent += 1) {
        expect(await send("/api/client-errors", "203.0.113.40")).toBe(200);
      }
      expect(await send("/api/client-errors", "203.0.113.40")).toBe(429);
      expect(warned).toHaveLength(1);
    } finally {
      await app.close();
      vi.useRealTimers();
    }
  });
});

describe("the counts a process takes itself", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function counter(countedHere?: number) {
    const Store = rateStoreIn(unaskedDatabase(), {
      warn: () => undefined,
      ...(countedHere === undefined ? {} : { countedHere }),
    });
    const store = new Store();
    const ask = (how: "incr" | "read", key: string) =>
      new Promise<{ current: number; ttl: number }>((resolve, reject) => {
        store[how](
          key,
          (error, count) => {
            if (error ?? !count) reject(error ?? new Error("no count"));
            else resolve(count);
          },
          60_000,
        );
      });
    return {
      hit: (key: string) => ask("incr", key),
      read: (key: string) => ask("read", key),
    };
  }

  it("start again with each window, and say when it ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 120_000 + 45_000 });
    const { hit, read } = counter();
    expect(await hit("a")).toEqual({ current: 1, ttl: 15_000 });
    expect(await hit("a")).toEqual({ current: 2, ttl: 15_000 });
    // Reading adds nothing.
    expect(await read("a")).toEqual({ current: 2, ttl: 15_000 });
    expect(await read("b")).toEqual({ current: 0, ttl: 15_000 });
    vi.setSystemTime(180_000);
    expect(await hit("a")).toEqual({ current: 1, ttl: 60_000 });
  });

  it("are bounded: the first one counted leaves its place", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 120_000 });
    const { hit, read } = counter(2);
    await hit("a");
    await hit("b");
    // Known already: nothing has to leave.
    expect((await hit("a")).current).toBe(2);
    await hit("c");
    expect((await read("a")).current).toBe(0);
    expect((await read("b")).current).toBe(1);
    expect((await read("c")).current).toBe(1);
  });
});
