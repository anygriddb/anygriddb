/**
 * What a process does to its database before it serves. Migrations are the
 * owner's: an application that signs in as a role of its own (ADR 0119)
 * changes nothing there, and only checks that they have run.
 */
import {
  assertKnownMigrations,
  knownMigrations,
  migrateDb,
} from "@anygriddb/db";
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { migrationsCurrent } from "./readiness.js";
import { migrateQueue, type QueueLog } from "./queue/worker.js";

/** The migrations this version needs have not run on the database. */
export class DatabaseNotPrepared extends Error {
  constructor() {
    super(
      "This database has not been brought to this version, and the role AnyGridDB signs in as cannot do it. Run `anygriddb database prepare` with the owner's address (docs/operations.md).",
    );
    this.name = "DatabaseNotPrepared";
  }
}

/** How long a message sent on one connection may take to reach another. */
const SESSION_PROBE_MS = 10_000;

/** The database is reached through a pooler that lends a server for each transaction. */
export class PooledConnection extends Error {
  constructor() {
    super(
      "AnyGridDB needs connections that keep their session on PostgreSQL: a message sent on one did not reach another that listened, as happens behind a pooler that lends a server for each transaction (PgBouncer in transaction mode, a provider's pooled address). Give DATABASE_URL the server's own address, or a pooler's in session mode (docs/operations.md).",
    );
    this.name = "PooledConnection";
  }
}

/**
 * Refuses connections that keep no session (ADR 0172). The bus hears what
 * other processes send, and the migrations, the queue's workers and a
 * copy's refresh hold locks as long as their session lasts: behind a
 * pooler that lends a server for each transaction, a connection that
 * listens hears nothing another sends, and a lock goes with a server the
 * pooler closes.
 */
export async function assertSessionConnection(
  pool: { connect(): Promise<pg.PoolClient> },
  waitMs = SESSION_PROBE_MS,
): Promise<void> {
  const channel = `anygriddb_probe_${randomBytes(8).toString("hex")}`;
  const listener = await pool.connect();
  let timer: NodeJS.Timeout | undefined;
  let hear: (message: pg.Notification) => void = () => undefined;
  const heard = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, waitMs);
    hear = (message) => {
      if (message.channel === channel) resolve(true);
    };
  });
  listener.on("notification", hear);
  try {
    await listener.query(`listen ${channel}`);
    const sender = await pool.connect();
    try {
      await sender.query("select pg_notify($1, '')", [channel]);
    } finally {
      sender.release();
    }
    if (!(await heard)) throw new PooledConnection();
    await listener.query(`unlisten ${channel}`);
    listener.release();
  } catch (error) {
    // A connection left listening, or lent by a pooler, is not given back.
    listener.release(true);
    throw error;
  } finally {
    clearTimeout(timer);
    listener.off("notification", hear);
  }
}

/**
 * Whether this session's role owns the tables. A database with no such
 * function is one this version has not migrated yet, or an empty one: only
 * an owner can bring it there, and it says so if it is not one.
 */
export async function signsInAsOwner(
  pool: Pick<pg.Pool, "query">,
): Promise<boolean> {
  const found = await pool.query<{ fn: string | null }>(
    "select to_regprocedure('public.ag_role_owns_store(name)')::text as fn",
  );
  if (!found.rows[0]?.fn) return true;
  const { rows } = await pool.query<{ owns: boolean }>(
    "select public.ag_role_owns_store(current_user) as owns",
  );
  return rows[0]?.owns === true;
}

/**
 * Refuses to start on a database a version behind this one, or one a
 * newer version brought further, as the owner's migrations refuse it.
 */
export async function assertPrepared(
  pool: Pick<pg.Pool, "query">,
): Promise<void> {
  const { rows } = await pool.query<{ name: string; checksum: string }>(
    "select name, checksum from schema_migrations",
  );
  const known = await knownMigrations();
  assertKnownMigrations(
    known,
    new Map(rows.map((row) => [row.name, row.checksum])),
  );
  const applied = rows.map((row) => row.name);
  if (
    !migrationsCurrent(
      applied,
      known.map((migration) => migration.name),
    )
  ) {
    throw new DatabaseNotPrepared();
  }
}

/** The migrations and the queue's schema: the owner's work. */
export async function migrateStore(
  pool: pg.Pool,
  connectionString: string,
  log: QueueLog,
): Promise<void> {
  // An operator accepts what a migration's check refused by naming it.
  await migrateDb(pool, undefined, {
    accept: process.env.ANYGRIDDB_ACCEPT_UPGRADE,
  });
  await migrateQueue(connectionString, log);
}
