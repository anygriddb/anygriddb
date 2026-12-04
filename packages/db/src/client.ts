import {
  CamelCasePlugin,
  CompiledQuery,
  Kysely,
  PostgresDialect,
  type PostgresDialectConfig,
  PostgresDriver,
  type PostgresPool,
  sql,
  type Transaction,
} from "kysely";
import pg from "pg";
import Cursor from "pg-cursor";
import { JsonValuesPlugin } from "./json-values.js";
import type { DB } from "./types.generated.js";

// `pg` reads these two types in the server's local time zone; AnyGridDB
// keeps dates as written and reads a timestamp without zone as UTC.
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);
pg.types.setTypeParser(
  pg.types.builtins.TIMESTAMP,
  (value: string) => new Date(`${value.replace(" ", "T")}Z`),
);

/**
 * The catalog, through Kysely. Property names are camelCase in TypeScript
 * and snake_case in PostgreSQL. User tables never go through this mapping:
 * their rows are read and written with `runStatement`.
 */
export type Database = Kysely<DB>;
export type Tx = Transaction<DB>;
/** The database, or an open transaction on it. */
export type Executor = Kysely<DB>;

type Statement = { text: string; values: readonly unknown[] };

/**
 * How long a query waits for a connection: to open one, or for one of the
 * pool's to come free. Past it the query fails, and so does the request,
 * rather than hang for as long as the database is out of reach (a network
 * that drops packets) or every connection is busy.
 */
export const POOL_WAIT_MS = 30_000;

/**
 * A transaction that has stopped running statements gives its locks back.
 * Set on this pool only: a session opened beside the application, with
 * its own connection, is not cut off.
 */
const IDLE_IN_TRANSACTION_TIMEOUT = "60s";

/**
 * What every session on AnyGridDB's own database reads and writes with,
 * whatever the server, the database or the role set (postgresql.conf,
 * ALTER DATABASE … SET, ALTER ROLE … SET): instants that add and subtract
 * in UTC, as on every engine (ADR 0005), dates in ISO (the driver reads no
 * other), a backslash as itself in a literal (`escape '\'`), and each
 * statement seeing what was committed before it (a count or a lock that
 * waited reads what it waited for), its tables found in public, never in
 * a schema of the role's name nor a temporary table first. Sent at
 * sign-in, where no setting of the server's or the role's takes their
 * place, by every connection to the database beside its own.
 */
export const SESSION_OPTIONS = [
  "-c TimeZone=UTC",
  "-c DateStyle=ISO,MDY",
  "-c standard_conforming_strings=on",
  "-c default_transaction_isolation=read\\ committed",
  "-c search_path=public,pg_temp",
].join(" ");

/** What pg_stat_activity and a slow-statement log call this process. */
const APPLICATION_NAME = "anygriddb-api";

/**
 * AnyGridDB's database gave no connection, or ended the one a statement
 * ran on. It does not answer, refuses the sign-in, or has none left:
 * nothing was sent. Or it stopped, restarted or was told to end the
 * session, or the network between them broke, under a statement: what
 * that statement's transaction had not committed is rolled back with the
 * session. The cause says which.
 */
export class DatabaseUnreachable extends Error {
  constructor(cause: unknown) {
    super("The database gave no connection, or ended the one in use", {
      cause,
    });
    this.name = "DatabaseUnreachable";
  }
}

/**
 * What says that a statement's connection is gone. The driver's own words
 * for a connection that ended under it, or that it already knows ended;
 * the system's codes for one the network broke; PostgreSQL's for a
 * session it ends (class 08, and 57P01 to 57P03: told to stop, stopping
 * after another process crashed, starting up or shutting down). Any other
 * failure is the statement's own: refused, or stopped by the pool's own
 * limits (57014, 55P03; and 25P03, which ends a session the application
 * left waiting in a transaction, its fault and not the server's).
 */
const ENDED_WORDS = new Set([
  "Connection terminated unexpectedly",
  "Connection terminated",
  "Client has encountered a connection error and is not queryable",
  "Client was closed and is not queryable",
]);
const BROKEN_CODES = new Set([
  "ECONNRESET",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
const ENDED_SESSION_CODES = new Set(["57P01", "57P02", "57P03"]);

function connectionEnded(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code =
    "code" in error && typeof error.code === "string" ? error.code : null;
  if (code === null) return ENDED_WORDS.has(error.message);
  return (
    code.startsWith("08") ||
    ENDED_SESSION_CODES.has(code) ||
    BROKEN_CODES.has(code)
  );
}

/**
 * A cursor that stops waiting once its connection is gone. Closing one
 * waits for the server to say it is ready again, which a server that
 * ended the connection never says: a read a few rows at a time that met
 * it would wait forever, its connection never given back to the pool.
 */
class EndingCursor<Row> extends Cursor<Row> {
  #ended = false;

  constructor(...args: ConstructorParameters<typeof Cursor<Row>>) {
    super(...args);
    // Told only to a listener; the reader is told by its read.
    this.on("error", (error: unknown) => {
      if (connectionEnded(error)) this.#ended = true;
    });
  }

  override close(): Promise<void>;
  override close(callback: (err: Error) => void): undefined;
  override close(callback?: (err: Error) => void): Promise<void> | undefined {
    if (callback !== undefined) {
      super.close(callback);
      return undefined;
    }
    // Nothing to wait for: the portal went with the session.
    return this.#ended ? Promise.resolve() : super.close();
  }
}

type Connection = Awaited<ReturnType<PostgresDriver["acquireConnection"]>>;

/** PostgreSQL found no room left on its disk for what it had to write. */
const DISK_FULL = "53100";

type Watchers = {
  onUnreachable: (error: DatabaseUnreachable) => void;
  onFull: (error: Error) => void;
};

/**
 * Kysely's driver, with what a statement meets when its connection ends
 * told apart from a statement that failed: it becomes `DatabaseUnreachable`,
 * as a connection the pool could not give does, counted once for each
 * connection it ends. Without it a request that was writing when the
 * server stopped would end as an internal fault. A statement refused for
 * a full disk is counted too.
 */
class WatchedDriver extends PostgresDriver {
  readonly #watched = new WeakSet<Connection>();
  readonly #ended = new WeakSet<Connection>();
  readonly #watchers: Watchers;

  constructor(config: PostgresDialectConfig, watchers: Watchers) {
    super(config);
    this.#watchers = watchers;
  }

  override async acquireConnection(
    options?: Parameters<PostgresDriver["acquireConnection"]>[0],
  ): Promise<Connection> {
    const connection = await super.acquireConnection(options);
    if (!this.#watched.has(connection)) {
      this.#watched.add(connection);
      this.#watch(connection);
    }
    return connection;
  }

  /**
   * A rollback on a connection that has ended has nothing left to undo:
   * the session took the transaction with it. Its failure would take the
   * place of the error that ended the transaction (a full disk, said by
   * the server as it stopped), which goes on instead.
   */
  override async rollbackTransaction(
    connection: Parameters<PostgresDriver["rollbackTransaction"]>[0],
  ): Promise<void> {
    try {
      await super.rollbackTransaction(connection);
    } catch (error) {
      if (!(error instanceof DatabaseUnreachable)) throw error;
    }
  }

  #told(connection: Connection, error: unknown): unknown {
    if (error instanceof DatabaseUnreachable) return error;
    if (!connectionEnded(error)) {
      if (error instanceof Error && Reflect.get(error, "code") === DISK_FULL) {
        this.#watchers.onFull(error);
      }
      return error;
    }
    const unreachable = new DatabaseUnreachable(error);
    if (!this.#ended.has(connection)) {
      this.#ended.add(connection);
      this.#watchers.onUnreachable(unreachable);
    }
    return unreachable;
  }

  /** Every statement on the connection, the transaction's own included. */
  #watch(connection: Connection): void {
    const execute = connection.executeQuery.bind(connection);
    const stream = connection.streamQuery.bind(connection);
    const told = (error: unknown) => this.#told(connection, error);
    connection.executeQuery = async (query, options) => {
      try {
        return await execute(query, options);
      } catch (error) {
        throw told(error);
      }
    };
    connection.streamQuery = async function* (query, chunkSize, options) {
      try {
        yield* stream(query, chunkSize, options);
      } catch (error) {
        throw told(error);
      }
    };
  }
}

export function createDb(
  connectionString: string,
  options: {
    max?: number;
    /** An idle connection failed, e.g. the server restarted. */
    onError?: (error: Error) => void;
    /**
     * A query got no connection, or the one it ran on ended under it:
     * once for each connection asked for or lost.
     */
    onUnreachable?: (error: DatabaseUnreachable) => void;
    /** A statement found no room left on the database's disk (53100). */
    onFull?: (error: Error) => void;
    waitMs?: number;
  } = {},
) {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    connectionTimeoutMillis: options.waitMs ?? POOL_WAIT_MS,
    application_name: APPLICATION_NAME,
    // jit=off: a page of lookups, rollups and formulas over them expands
    // into many small subqueries; PostgreSQL's JIT can spend seconds
    // compiling work that runs in milliseconds, past the read timeout.
    options: `${SESSION_OPTIONS} -c idle_in_transaction_session_timeout=${IDLE_IN_TRANSACTION_TIMEOUT} -c jit=off`,
    // A backstop for work that does not set its own limit. Reads use
    // `readWithin` (15s). A lock wait gives the connection back sooner.
    statement_timeout: 60_000,
    lock_timeout: 15_000,
  });
  // Without a listener, a connection's error would end the process: the
  // pool listens to idle ones and replaces them, but a connection in use
  // has no listener between two queries (a transaction waiting on the
  // application, a server restarting). Each one gets its own; the next
  // query on it then fails, and the pool drops it when it is released.
  const onError = options.onError ?? (() => undefined);
  pool.on("error", onError);
  pool.on("connect", (client) => {
    client.on("error", onError);
  });
  const onUnreachable = options.onUnreachable ?? (() => undefined);
  // A connection the pool cannot give is told apart from a statement that
  // failed: the request did nothing, and its caller may say so. The rest
  // is the pool's own, which Kysely reads to cancel a query.
  const own: PostgresPool = pool;
  const connecting: PostgresPool = {
    Client: own.Client,
    options: own.options,
    connect: () =>
      pool.connect().catch((error: unknown) => {
        const unreachable = new DatabaseUnreachable(error);
        onUnreachable(unreachable);
        throw unreachable;
      }),
    end: () => pool.end(),
  };
  const config: PostgresDialectConfig = {
    pool: connecting,
    cursor: EndingCursor,
  };
  const db = new Kysely<DB>({
    dialect: new (class extends PostgresDialect {
      override createDriver() {
        return new WatchedDriver(config, {
          onUnreachable,
          onFull: options.onFull ?? (() => undefined),
        });
      }
    })(config),
    plugins: [
      // Column names only: keys inside jsonb documents (audit snapshots,
      // view and field configs) are data and stay as written.
      new CamelCasePlugin({ maintainNestedObjectKeys: true }),
      new JsonValuesPlugin(),
    ],
  });
  return {
    db,
    pool,
    close: async () => {
      // Kysely ends the pool only once it used it itself.
      await db.destroy();
      if (!pool.ended) await pool.end();
    },
  };
}

/**
 * Runs SQL built by `@anygriddb/core` (user tables, the read engine) on
 * the database or inside a transaction. Column names come back exactly as
 * PostgreSQL sends them.
 */
export async function runStatement<Row = Record<string, unknown>>(
  executor: Executor,
  statement: Statement,
): Promise<Row[]> {
  const result = await executor
    .withoutPlugins()
    .executeQuery<Row>(
      CompiledQuery.raw(statement.text, [...statement.values]),
    );
  return result.rows;
}

/**
 * The same statement, a few rows at a time, for a reader that may stop
 * before the last: leaving the loop closes the cursor.
 */
async function* streamStatement(
  executor: Executor,
  statement: Statement,
  chunkSize: number,
): AsyncGenerator<Record<string, unknown>[]> {
  const chunks = executor
    .withoutPlugins()
    .getExecutor()
    .stream<Record<string, unknown>>(
      CompiledQuery.raw(statement.text, [...statement.values]),
      chunkSize,
    );
  for await (const chunk of chunks) yield chunk.rows;
}

export type StatementStream = (
  statement: Statement,
  chunkSize: number,
) => AsyncGenerator<Record<string, unknown>[]>;

/**
 * A read under a time limit, so one query cannot hold a connection. Given
 * a transaction, it reads in it: the pages of one long read then all see
 * the rows as they were when it began.
 */
export async function readWithin<T>(
  db: Database,
  timeout: string,
  body: (
    run: (statement: Statement) => Promise<Record<string, unknown>[]>,
    stream: StatementStream,
  ) => Promise<T>,
): Promise<T> {
  if (!/^\d+(ms|s|min)$/.test(timeout)) throw new Error("Invalid timeout");
  const within = async (tx: Database) => {
    // The session is in UTC (SESSION_OPTIONS): the reader's zone applies
    // where a formula asks for it.
    await sql.raw(`set local statement_timeout = '${timeout}'`).execute(tx);
    return body(
      (statement) => runStatement(tx, statement),
      (statement, chunkSize) => streamStatement(tx, statement, chunkSize),
    );
  };
  return db.isTransaction ? within(db) : db.transaction().execute(within);
}
