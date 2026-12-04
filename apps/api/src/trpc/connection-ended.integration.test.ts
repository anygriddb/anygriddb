/**
 * A row write whose connection to AnyGridDB's own database ends under it,
 * as when PostgreSQL stops or restarts mid-write: the person is told the
 * database could not be reached, never an internal error, and nothing of
 * the write is kept.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import type { Env } from "../env.js";
import { createTestDatabase } from "../test-database.js";
import {
  browserFactory,
  enrollTotp,
  errorCode,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");

describe("a write whose database connection ends under it", () => {
  let db: Database;
  let owner: pg.Pool;
  let close: (() => Promise<void>) | undefined;
  const env = {
    AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
    PUBLIC_URL: "https://grid.example.org",
  } as unknown as Env;
  const hub = {
    closeUser: () => 0,
    closeAllBut: () => 0,
    closeSession: () => 0,
  };
  const writer = browserFactory({ db: () => db, env, hub })();
  let tableId = "";
  let physical = "";

  beforeAll(async () => {
    const created = await createTestDatabase("connection_ended");
    db = created.db;
    owner = created.owner.pool;
    close = created.close;
    await writer.signUpFirst({
      email: `writer-${suffix}@example.org`,
      displayName: "Wren Writer",
      password: "correct horse battery staple",
    });
    await enrollTotp(writer);
    const baseId = (await writer.call().catalog.createBase({ name: "Ward" }))
      .id;
    tableId = (
      await writer.call().catalog.createTable({
        baseId,
        name: "Notes",
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      })
    ).id;
    physical = (
      await db
        .selectFrom("dataTables")
        .select("physicalName")
        .where("id", "=", tableId)
        .executeTakeFirstOrThrow()
    ).physicalName;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("answers database_unreachable, keeps nothing, and the next one goes through", async () => {
    // The table held from beside: the write waits on it, its server
    // process seen waiting, then ended as a stopping server ends it.
    const holder = await owner.connect();
    try {
      await holder.query("begin");
      await holder.query(`lock table "${physical}" in access exclusive mode`);
      const write = errorCode(
        writer.call().rows.insert({ tableId, values: { title: "lost" } }),
      );
      const pid = await vi.waitFor(
        async () => {
          const { rows } = await holder.query<{ pid: number }>(
            `select pid from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'
                and pid <> pg_backend_pid()`,
          );
          const [waiting] = rows;
          if (!waiting) throw new Error("the write is not waiting yet");
          return waiting.pid;
        },
        { timeout: 10_000, interval: 50 },
      );
      await holder.query("select pg_terminate_backend($1)", [pid]);
      expect(await write).toBe("database_unreachable");
    } finally {
      await holder.query("rollback");
      holder.release();
    }
    const { rows } = await owner.query<{ kept: string }>(
      `select count(*) as kept from "${physical}" where title = 'lost'`,
    );
    expect(rows[0]?.kept).toBe("0");
    expect(
      await errorCode(
        writer.call().rows.insert({ tableId, values: { title: "kept" } }),
      ),
    ).toBe("ok");
  });
});
