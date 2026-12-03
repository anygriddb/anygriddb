/**
 * The sign-in trail at its collectors (ADR 0175), against a real database:
 * each collector reads the trail after the last event it took, in the
 * order the events were written; one that refuses keeps its place and
 * holds back neither the other nor the trail; an event of a transaction
 * still open is waited for, never passed over.
 */
import { randomBytes } from "node:crypto";
import { migrateDb, type Database } from "@anygriddb/db";
import { sql } from "kysely";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordAuthEvent } from "../auth/auth-events.js";
import { keyRing } from "../auth/key-ring.js";
import {
  catalogBefore,
  MIGRATIONS,
} from "../data/catalog-before.test-helpers.js";
import { migrateQueue } from "../queue/worker.js";
import { createTestDatabase } from "../test-database.js";
import type { CollectorPayload } from "./siem.js";
import { type FeedCollector, feedSignIns } from "./sign-in-feed.js";

const key = keyRing(randomBytes(32), "test");
const quiet = () => undefined;
const QUIET_LOG = { error: quiet, warn: quiet, info: quiet, debug: quiet };

/** Two collectors that keep what they take, either of which can be down. */
function collectors() {
  const got: Record<FeedCollector, CollectorPayload[]> = {
    siem: [],
    syslog: [],
  };
  const down = new Set<FeedCollector>();
  const take = (collector: FeedCollector) => (payload: CollectorPayload) => {
    if (down.has(collector)) {
      return Promise.reject(new Error(`${collector} is down`));
    }
    got[collector].push(payload);
    return Promise.resolve();
  };
  const details = (collector: FeedCollector) =>
    got[collector].map((payload) => payload.detail);
  return {
    got,
    down,
    details,
    send: { siem: take("siem"), syslog: take("syslog") },
  };
}

/**
 * Runs the feed until `done`, answering what the last run threw: the
 * horizon is the cluster's, which the other tests' transactions hold too.
 */
async function feedUntil(
  run: () => Promise<number>,
  done: () => boolean,
): Promise<unknown> {
  let thrown: unknown;
  for (let tries = 0; tries < 100 && !done(); tries += 1) {
    thrown = await run().then(
      () => undefined,
      (error: unknown) => error,
    );
    if (!done()) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return thrown;
}

describe("the sign-in trail at its collectors", () => {
  let db: Database;
  let pool: pg.Pool;
  let owner: Database;
  let close: (() => Promise<void>) | undefined;
  const sink = collectors();
  const run = () =>
    feedSignIns({ db, key, syslog: undefined, send: sink.send, runMs: 5_000 });

  /** The ids of the events written with these details, in their order. */
  async function written(...details: string[]): Promise<string[]> {
    const { rows } = await sql<{ id: string }>`select id::text as id
      from auth_events where detail = any(${details}::text[])
      order by write_order`.execute(owner);
    return rows.map((row) => row.id);
  }

  beforeAll(async () => {
    const created = await createTestDatabase("sign_in_feed");
    db = created.db;
    pool = created.pool;
    owner = created.owner.db;
    close = created.close;
    // Each collector's place, where the trail ends now.
    await run();
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("sends each collector the events it watches, in the order they were written, each with its id", async () => {
    await recordAuthEvent(db, { action: "login_failure", detail: "one" });
    await recordAuthEvent(db, { action: "login_success", detail: "unseen" });
    // The link the command that lets an operator back in gives (ADR 0082).
    await recordAuthEvent(db, {
      action: "password_reset_requested",
      method: "command",
      detail: "reset",
    });
    await recordAuthEvent(db, { action: "account_locked", detail: "two" });
    await feedUntil(
      run,
      () => sink.got.siem.length >= 3 && sink.got.syslog.length >= 3,
    );
    const ids = await written("one", "reset", "two");
    for (const collector of ["siem", "syslog"] as const) {
      expect(sink.details(collector)).toEqual(["one", "reset", "two"]);
      expect(sink.got[collector].map((payload) => payload.id)).toEqual(ids);
    }
  });

  it("waits for an event whose transaction is still open, and sends it before what came after", async () => {
    sink.got.siem.length = 0;
    sink.got.syslog.length = 0;
    const slow = await pool.connect();
    try {
      await slow.query("begin");
      await slow.query(
        "insert into auth_events (action, detail) values ('account_locked', 'slow')",
      );
      // Written after, ended first.
      await recordAuthEvent(db, { action: "account_unlocked", detail: "fast" });
      for (let tries = 0; tries < 5; tries += 1) {
        await run();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(sink.details("siem")).toEqual([]);
      await slow.query("commit");
    } finally {
      // Closed rather than given back: a transaction left open would hold
      // every later test's horizon.
      slow.release(true);
    }
    await feedUntil(
      run,
      () => sink.got.siem.length >= 2 && sink.got.syslog.length >= 2,
    );
    expect(sink.details("siem")).toEqual(["slow", "fast"]);
    expect(sink.details("syslog")).toEqual(["slow", "fast"]);
  });

  it("keeps the place of a collector that refuses, holding back neither the other nor the trail", async () => {
    sink.got.siem.length = 0;
    sink.got.syslog.length = 0;
    sink.down.add("siem");
    await recordAuthEvent(db, { action: "account_locked", detail: "a" });
    await recordAuthEvent(db, { action: "account_unlocked", detail: "b" });
    const thrown = await feedUntil(run, () => sink.got.syslog.length >= 2);
    expect(thrown).toMatchObject({ message: "siem is down" });
    expect(sink.details("syslog")).toEqual(["a", "b"]);
    expect(sink.details("siem")).toEqual([]);
    const failed = async () =>
      (
        await sql<{ failed: boolean }>`select failed_at is not null as failed
          from sign_in_feeds where collector = 'siem'`.execute(owner)
      ).rows[0]?.failed;
    expect(await failed()).toBe(true);

    // Back: what it missed, in its order, once; the other gets nothing again.
    sink.down.delete("siem");
    await feedUntil(run, () => sink.got.siem.length >= 2);
    await run();
    expect(sink.details("siem")).toEqual(["a", "b"]);
    expect(sink.details("syslog")).toEqual(["a", "b"]);
    expect(await failed()).toBe(false);
  });

  it("forgets the place of a collector no longer named, and one named again starts from then", async () => {
    sink.got.siem.length = 0;
    const syslogOnly = () =>
      feedSignIns({
        db,
        key,
        syslog: undefined,
        send: { syslog: sink.send.syslog },
        runMs: 5_000,
      });
    await syslogOnly();
    const { rows } = await sql<{ collector: string }>`select collector
      from sign_in_feeds order by collector`.execute(owner);
    expect(rows.map((row) => row.collector)).toEqual(["syslog"]);
    await recordAuthEvent(db, { action: "account_locked", detail: "unnamed" });
    await run();
    await recordAuthEvent(db, { action: "account_locked", detail: "named" });
    await feedUntil(run, () => sink.got.siem.length >= 1);
    await run();
    expect(sink.details("siem")).toEqual(["named"]);
  });

  it("keeps each event's place in the trail as it was written, even for the tables' owner", async () => {
    await expect(
      sql`update auth_events set write_order = write_order + 1000
        where detail = 'one'`.execute(owner),
    ).rejects.toThrow("Auth events are append-only");
    await expect(
      sql`update auth_events set xact_id = null where detail = 'one'`.execute(
        owner,
      ),
    ).rejects.toThrow("Auth events are append-only");
    // What erasure does to an event is still allowed.
    await sql`update auth_events set ip = null where detail = 'one'`.execute(
      owner,
    );
  });

  it("asks for one run, in the collectors' own queue, for the events they watch", async () => {
    const waiting = async () =>
      (
        await sql<{ queue: string | null }>`select queue_name as queue
          from graphile_worker.jobs where task_identifier = 'sign_in_feed'`.execute(
          owner,
        )
      ).rows;
    await sql`select graphile_worker.complete_jobs(array(
      select id from graphile_worker.jobs
       where task_identifier = 'sign_in_feed'))`.execute(owner);
    await recordAuthEvent(db, { action: "login_success" });
    expect(await waiting()).toEqual([]);
    await recordAuthEvent(db, { action: "login_failure" });
    await recordAuthEvent(db, { action: "account_locked" });
    expect(await waiting()).toEqual([{ queue: "sign_in_feed" }]);
  });
});

describe("the sign-in trail's collectors after the upgrade", () => {
  it("send the events their tasks were still waiting for, then the trail's", async () => {
    const { db, pool, close } = await catalogBefore("0178");
    const sink = collectors();
    try {
      await migrateQueue(pool.options.connectionString ?? "", QUIET_LOG);
      // Long before: already sent, and not sent again.
      await sql`insert into auth_events (action, detail, occurred_at)
        values ('login_failure', 'long ago', now() - interval '1 hour')`.execute(
        db,
      );
      // Waiting, each with its task, for the HTTPS collector only.
      for (const detail of ["waiting one", "waiting two"]) {
        await sql`insert into auth_events (action, detail)
          values ('login_failure', ${detail})`.execute(db);
        await sql`select graphile_worker.add_job('siem_event',
          json_build_object('action', 'login_failure'), max_attempts => 3)`.execute(
          db,
        );
      }

      await migrateDb(pool, MIGRATIONS);

      const { rows: tasks } = await sql<{ count: string }>`select count(*)
        from graphile_worker.jobs
       where task_identifier in ('siem_event', 'syslog_event')`.execute(db);
      expect(tasks[0]?.count).toBe("0");
      await recordAuthEvent(db, { action: "account_locked", detail: "after" });
      const run = () =>
        feedSignIns({
          db,
          key,
          syslog: undefined,
          send: sink.send,
          runMs: 5_000,
        });
      await feedUntil(
        run,
        () => sink.got.siem.length >= 3 && sink.got.syslog.length >= 1,
      );
      await run();
      expect(sink.details("siem")).toEqual([
        "waiting one",
        "waiting two",
        "after",
      ]);
      // It had nothing waiting: the trail from the upgrade on.
      expect(sink.details("syslog")).toEqual(["after"]);
    } finally {
      await close();
    }
  }, 120_000);
});
