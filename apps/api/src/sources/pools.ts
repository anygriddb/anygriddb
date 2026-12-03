/**
 * One connection pool per source, opened on its first read (ADR 0006).
 * It holds at most the source's connection limit; every read runs in a
 * read-only transaction under the source's time limit, so a mistaken
 * query can neither write nor run long. Writes, which an administrator
 * enables per table, run in their own read-write transaction under the
 * same limit, and wait a short while at most for a row another write
 * holds. A change of the source's settings or password opens a new pool
 * and drains the old one.
 */
import type { KeyRing } from "../auth/key-ring.js";
import {
  AppError,
  isCopySourceEngine,
  rewritePlaceholders,
  withExactFloats,
} from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import mysql from "mysql2/promise";
import pg from "pg";
import { decryptSecret } from "../auth/crypto.js";
import { mysqlOptions, mysqlSourceError } from "./mysql.js";
import { postgresSourceError } from "./postgres.js";
import {
  openSqlServer,
  sqlServerConnection,
  sqlServerExecute,
  firstSqlServerError,
  sqlServerSourceError,
} from "./sqlserver.js";
import {
  connectOracle,
  oracleErrorNumber,
  oracleExecute,
  oracleSourceError,
} from "./oracle.js";
import { ISOLATION_LEVEL, type Connection } from "tedious";
import type { Connection as OracleConnection } from "oracledb";
import type { SourceSettings } from "./types.js";
import { copyConnector, type CopyRequest, type CopyRow } from "./copy/index.js";
import { connectionQueue } from "./connection-queue.js";
import { ANSWER_GRACE_MS, Watched } from "./answer-limit.js";
import { writeError } from "./write-errors.js";
import { measureSource } from "../observability.js";
import { plaintextColumn } from "../relaxations.js";

export type Statement = { text: string; values: readonly unknown[] };
export type Run = (statement: Statement) => Promise<Record<string, unknown>[]>;
/** A statement that changes rows: what it returned, and how many it changed. */
export type Change = (
  statement: Statement,
) => Promise<{ rows: Record<string, unknown>[]; affected: number }>;
export type WriteBody<T> = (run: Run, change: Change) => Promise<T>;

type Log = (error: unknown) => void;

/** One engine's pool: reads in a read-only transaction, writes, and closes. */
type Backend = {
  read<T>(body: (run: Run) => Promise<T>, log: Log): Promise<T>;
  write<T>(body: WriteBody<T>, log: Log): Promise<T>;
  end(): Promise<void>;
};

/** At most this long waiting for a row another write holds. */
const LOCK_WAIT_MS = 10_000;

/**
 * Errors of writes whose transaction was rolled back: nothing changed.
 * Any other failure of a write, such as one while it commits, leaves its
 * outcome unknown until the row is read again.
 */
const rolledBack = new WeakSet();

export function wasRolledBack(error: unknown): boolean {
  return typeof error === "object" && error !== null && rolledBack.has(error);
}

/** Runs a write's body, rolls back on failure, and marks the error so. */
async function inWrite<T>(
  body: () => Promise<T>,
  commit: () => Promise<unknown>,
  rollback: () => Promise<unknown>,
  mapped: (error: unknown) => AppError,
): Promise<T> {
  let result: T;
  try {
    result = await body();
  } catch (error) {
    const failure = mapped(error);
    const undone = await rollback().then(
      () => true,
      () => false,
    );
    if (undone) rolledBack.add(failure);
    throw failure;
  }
  try {
    await commit();
  } catch (error) {
    throw mapped(error);
  }
  return result;
}

/** Unpacks a row a read returned as one JSON object (see dialect.ts). */
function unpacked(row: Record<string, unknown>): Record<string, unknown> {
  const packed: unknown = row.ag_row;
  if (packed === undefined) return row;
  return withExactFloats(
    (typeof packed === "string"
      ? JSON.parse(packed)
      : (packed ?? {})) as Record<string, unknown>,
  );
}

type Entry = {
  backend: Backend;
  replica: Backend | null;
  stamp: string;
  engine: string;
};

type SourceRow = {
  engine: string;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  tlsCa: string | null;
  allowPlaintext: boolean;
  connectionLimit: number;
  queryTimeoutMs: number;
};

/** What a failed PostgreSQL read tells the person. */
function postgresReadError(error: unknown, log: Log): AppError {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : undefined;
  // undefined_table, undefined_column: the schema moved under the catalog.
  if (code === "42P01" || code === "42703")
    return new AppError("source_schema_changed", { cause: error });
  if (code === "22003") {
    return new AppError("source_number_overflow", { cause: error });
  }
  const mapped = postgresSourceError(error);
  if (mapped.code !== "source_unreachable" || code === undefined) {
    if (mapped.code === "source_unreachable") log(error);
    return mapped;
  }
  // A SQL error of the client's database, not a network one.
  if (/^[0-9A-Z]{5}$/.test(code)) {
    log(error);
    return new AppError("source_query_failed", { cause: error });
  }
  return mapped;
}

/** What a failed MySQL or MariaDB read tells the person. */
function mysqlReadError(error: unknown, log: Log): AppError {
  if (error instanceof AppError) return error;
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : undefined;
  if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR")
    return new AppError("source_schema_changed", { cause: error });
  if (code === "ER_DATA_OUT_OF_RANGE") {
    return new AppError("source_number_overflow", { cause: error });
  }
  const mapped = mysqlSourceError(error);
  if (mapped.code !== "source_unreachable") return mapped;
  log(error);
  // A SQL error of the client's database carries its SQL state.
  if (error && typeof error === "object" && "sqlState" in error) {
    return new AppError("source_query_failed", { cause: error });
  }
  return mapped;
}

function postgresBackend(
  row: SourceRow,
  plaintext: boolean,
  log: Log,
): Backend {
  const pool = new pg.Pool({
    host: row.host,
    port: row.port,
    database: row.database,
    user: row.username,
    password: row.password,
    application_name: "AnyGridDB",
    max: row.connectionLimit,
    idleTimeoutMillis: 60_000,
    // Both a new connection and the wait for a free one.
    connectionTimeoutMillis: 10_000,
    query_timeout: row.queryTimeoutMs + ANSWER_GRACE_MS,
    ssl: plaintext
      ? false
      : { rejectUnauthorized: true, ca: row.tlsCa ?? undefined },
  });
  // A connection in use has no listener between two queries (pg-pool's is
  // for idle ones): a client's database that ends it, as when restarted or
  // dropped, would end the process. The next query on it fails instead.
  pool.on("error", log);
  pool.on("connect", (client) => {
    client.on("error", log);
  });
  /** A pooled connection, watched, and its statements. */
  const session = async (failed: (error: unknown) => AppError) => {
    let client: pg.PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      throw failed(error);
    }
    const watched = new Watched();
    const query = (text: string, values: readonly unknown[] = []) =>
      watched.send(() => client.query(text, [...values]));
    return {
      query,
      rollback: () => watched.rollback(() => client.query("rollback")),
      release: () => {
        client.release(watched.lost);
      },
    };
  };
  return {
    async read(body, readLog) {
      const { query, rollback, release } = await session((error) =>
        postgresReadError(error, readLog),
      );
      try {
        await query("begin read only");
        await query(
          `set local statement_timeout = ${String(row.queryTimeoutMs)}`,
        );
        // Instants add and subtract in UTC, as on every engine (ADR 0005).
        await query("set local time zone 'UTC'");
        // A float's text is its shortest exact form, whatever the role sets.
        await query("set local extra_float_digits = 1");
        const result = await body(
          async (statement) =>
            (await query(statement.text, statement.values)).rows as Record<
              string,
              unknown
            >[],
        );
        await query("commit");
        return result;
      } catch (error) {
        await rollback().catch(() => undefined);
        throw postgresReadError(error, readLog);
      } finally {
        release();
      }
    },
    async write(body, writeLog) {
      const { query, rollback, release } = await session((error) =>
        postgresReadError(error, writeLog),
      );
      const mapped = (error: unknown) =>
        writeError("postgres", error) ?? postgresReadError(error, writeLog);
      try {
        await query("begin");
        return await inWrite(
          async () => {
            await query(
              `set local statement_timeout = ${String(row.queryTimeoutMs)}`,
            );
            await query(
              `set local lock_timeout = ${String(Math.min(row.queryTimeoutMs, LOCK_WAIT_MS))}`,
            );
            await query("set local time zone 'UTC'");
            await query("set local extra_float_digits = 1");
            return body(
              async (statement) =>
                (await query(statement.text, statement.values)).rows as Record<
                  string,
                  unknown
                >[],
              async (statement) => {
                const answer = await query(statement.text, statement.values);
                return {
                  rows: answer.rows as Record<string, unknown>[],
                  affected: answer.rowCount ?? 0,
                };
              },
            );
          },
          () => query("commit"),
          rollback,
          mapped,
        );
      } catch (error) {
        throw mapped(error);
      } finally {
        release();
      }
    },
    end: () => pool.end(),
  };
}

/**
 * The read engine writes `$n` placeholders (ADR 0005); MySQL's are `?`,
 * in order of appearance. Quoted text and identifiers are left alone: a
 * JSON path such as `'$[0]'` is not a placeholder.
 */
export function toPositional(statement: Statement): {
  text: string;
  values: unknown[];
} {
  const values: unknown[] = [];
  const text = rewritePlaceholders(
    statement.text,
    statement.values.length,
    (position) => {
      values.push(statement.values[position - 1]);
      return "?";
    },
  );
  return { text, values };
}

/** SQL Server's placeholders are named: `$3` reads `@p3`, values unchanged. */
function toNamed(statement: Statement): string {
  return rewritePlaceholders(
    statement.text,
    statement.values.length,
    (position) => `@p${String(position)}`,
  );
}

/**
 * Oracle binds an array by the order placeholders appear in, whatever their
 * names: each `$n` becomes the next `:k`, its value repeated where `$n` is,
 * and a value no placeholder reads is left out.
 */
export function toOracle(statement: Statement): {
  text: string;
  values: unknown[];
} {
  const values: unknown[] = [];
  const text = rewritePlaceholders(
    statement.text,
    statement.values.length,
    (position) => {
      values.push(statement.values[position - 1]);
      return `:${String(values.length)}`;
    },
  );
  return { text, values };
}

type MysqlAnswer = mysql.RowDataPacket[] | mysql.ResultSetHeader;

function mysqlBackend(row: SourceRow, plaintext: boolean, log: Log): Backend {
  const mariadb = row.engine === "mariadb";
  const timeout = row.queryTimeoutMs + ANSWER_GRACE_MS;
  // Every connection reads as the engine expects (see dialect.ts):
  // quoted identifiers, `||`, literal backslashes, UTC, long link lists,
  // and the source's time limit.
  const timeLimit = mariadb
    ? `max_statement_time = ${String(row.queryTimeoutMs / 1000)}`
    : `max_execution_time = ${String(row.queryTimeoutMs)}`;
  // A value a column cannot hold is refused, never cut or clamped. A lock
  // on a row, and one on a table's definition (a DBA's ALTER TABLE or LOCK
  // TABLES), is waited for no longer than the source's limit.
  const lockWait = Math.max(
    1,
    Math.ceil(Math.min(row.queryTimeoutMs, LOCK_WAIT_MS) / 1000),
  );
  const settings = `set session sql_mode = concat_ws(',', @@session.sql_mode, 'ANSI_QUOTES', 'PIPES_AS_CONCAT', 'NO_BACKSLASH_ESCAPES', 'STRICT_ALL_TABLES'), time_zone = '+00:00', group_concat_max_len = 16777216, div_precision_increment = 30, innodb_lock_wait_timeout = ${String(lockWait)}, lock_wait_timeout = ${String(lockWait)}, ${timeLimit}`;
  // A connection the server ended, or one a statement left unanswered.
  const ended = new WeakSet<mysql.Connection>();
  const queue = connectionQueue<mysql.Connection>(row.connectionLimit, {
    open: async () => {
      const connection = await mysql.createConnection({
        ...mysqlOptions(row, plaintext),
        // Each page is its own statement: keep few prepared on a connection.
        maxPreparedStatements: 64,
      });
      const end = () => {
        ended.add(connection);
        queue.drop(connection);
      };
      // One the server ends between two statements fails the next one,
      // never the process.
      connection.on("error", (error: unknown) => {
        log(error);
        end();
      });
      connection.on("end", end);
      try {
        await connection.query({ sql: settings, timeout });
      } catch (error) {
        connection.destroy();
        throw error;
      }
      return connection;
    },
    usable: (connection) => !ended.has(connection),
    close: (connection) =>
      ended.has(connection)
        ? connection.destroy()
        : connection.end().catch(() => connection.destroy()),
  });
  /** A connection of the queue, watched, and its statements. */
  const session = async (failed: (error: unknown) => AppError) => {
    let connection: mysql.Connection;
    try {
      connection = await queue.acquire();
    } catch (error) {
      throw failed(error);
    }
    const watched = new Watched();
    const query = (sql: string) =>
      watched.send(() => connection.query({ sql, timeout }));
    /** A statement of the read engine, prepared. */
    const execute = async (statement: Statement) => {
      const positional = toPositional(statement);
      const [answer] = await watched.send(() =>
        connection.execute<MysqlAnswer>(
          { sql: positional.text, timeout },
          positional.values as never,
        ),
      );
      return answer;
    };
    return {
      query,
      execute,
      rollback: () =>
        watched.rollback(() => connection.query({ sql: "rollback", timeout })),
      release: () => {
        if (watched.lost) ended.add(connection);
        queue.release(connection, watched.lost);
      },
    };
  };
  return {
    async read(body, readLog) {
      const { query, execute, rollback, release } = await session((error) =>
        mysqlReadError(error, readLog),
      );
      try {
        await query("start transaction read only");
        const result = await body(async (statement) => {
          // A result row comes as one JSON object (see dialect.ts): JSON
          // already on MySQL, its text on MariaDB.
          const rows = (await execute(statement)) as mysql.RowDataPacket[];
          return rows.map(unpacked);
        });
        await query("commit");
        return result;
      } catch (error) {
        await rollback().catch(() => undefined);
        throw mysqlReadError(error, readLog);
      } finally {
        release();
      }
    },
    async write(body, writeLog) {
      const { query, execute, rollback, release } = await session((error) =>
        mysqlReadError(error, writeLog),
      );
      const engine = mariadb ? "mariadb" : "mysql";
      const mapped = (error: unknown) =>
        writeError(engine, error) ?? mysqlReadError(error, writeLog);
      const changed = async (statement: Statement) => {
        const answer = await execute(statement);
        return Array.isArray(answer)
          ? { rows: answer.map(unpacked), affected: answer.length }
          : { rows: [], affected: answer.affectedRows };
      };
      try {
        // Each statement reads what committed last: the rows it changes
        // are locked first, so nothing moves under the comparison.
        await query("set transaction isolation level read committed");
        await query("start transaction");
        return await inWrite(
          () =>
            body(async (statement) => (await changed(statement)).rows, changed),
          () => query("commit"),
          rollback,
          mapped,
        );
      } catch (error) {
        throw mapped(error);
      } finally {
        release();
      }
    },
    end: () => queue.end(),
  };
}

/** What a failed SQL Server read tells the person. */
function sqlServerReadError(raised: unknown, log: Log): AppError {
  if (raised instanceof AppError) return raised;
  const error = firstSqlServerError(raised);
  const number =
    error && typeof error === "object" && "number" in error
      ? Number(error.number)
      : undefined;
  // 208: invalid object name; 207: invalid column name.
  if (number === 208 || number === 207)
    return new AppError("source_schema_changed", { cause: error });
  // 8632: an expression services limit; 8623: the query processor ran
  // out of internal resources. Both mean a query too complex to compile.
  if (number === 8632 || number === 8623)
    return new AppError("source_query_too_complex", { cause: error });
  // 8115: arithmetic overflow.
  if (number === 8115) {
    return new AppError("source_number_overflow", { cause: error });
  }
  const mapped = sqlServerSourceError(error);
  if (mapped.code !== "source_unreachable") return mapped;
  log(error);
  // A SQL error of the client's database carries its number.
  if (number !== undefined && Number.isFinite(number)) {
    return new AppError("source_query_failed", { cause: error });
  }
  return mapped;
}

/** Begins, commits, or rolls back a transaction with tedious's own calls. */
function transaction(
  connection: Connection,
  step: "begin" | "commit" | "rollback",
): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error: Error | null | undefined) => {
      if (error) reject(error);
      else resolve();
    };
    if (step === "begin") {
      connection.beginTransaction(
        done,
        "anygriddb",
        ISOLATION_LEVEL.READ_COMMITTED,
      );
    } else if (step === "commit") {
      connection.commitTransaction(done);
    } else {
      connection.rollbackTransaction(done);
    }
  });
}

/**
 * Connections to a SQL Server source, at most its connection limit:
 * tedious has no pool, so this one keeps idle connections and queues the
 * reads that wait for one.
 */
function sqlServerBackend(
  row: SourceRow,
  plaintext: boolean,
  log: Log,
): Backend {
  const source = { ...row, engine: "sqlserver" as const };
  // tedious reports a connection the server ended by its "end" event.
  const dropped = new WeakSet<Connection>();
  const queue = connectionQueue<Connection>(row.connectionLimit, {
    open: async () => {
      const connection = sqlServerConnection(source, {
        allowPlaintext: plaintext,
      });
      await openSqlServer(connection);
      connection.on("end", () => {
        dropped.add(connection);
        queue.drop(connection);
      });
      return connection;
    },
    usable: (connection) => !dropped.has(connection),
    close: (connection) => {
      connection.close();
    },
  });
  const { acquire, release } = queue;
  return {
    async read(body, readLog) {
      let connection: Connection;
      try {
        connection = await acquire();
      } catch (error) {
        log(error);
        throw sqlServerReadError(error, readLog);
      }
      let broken = false;
      try {
        // SQL Server has no read-only transaction: the dedicated account's
        // rights keep the read a read (ADR 0026). The driver's own
        // transaction: one begun in sp_executesql would not outlive it.
        await transaction(connection, "begin");
        const result = await body(async (statement) => {
          const { rows } = await sqlServerExecute(
            connection,
            toNamed(statement),
            statement.values,
          );
          // A result row comes as one FOR JSON object (see the dialect).
          return rows.map(unpacked);
        });
        await transaction(connection, "commit");
        return result;
      } catch (error) {
        await transaction(connection, "rollback").catch(() => {
          broken = true;
        });
        throw sqlServerReadError(error, readLog);
      } finally {
        release(connection, broken);
      }
    },
    async write(body, writeLog) {
      let connection: Connection;
      try {
        connection = await acquire();
      } catch (error) {
        log(error);
        throw sqlServerReadError(error, writeLog);
      }
      const mapped = (error: unknown) =>
        writeError("sqlserver", error) ?? sqlServerReadError(error, writeLog);
      const execute = async (statement: Statement) => {
        const answer = await sqlServerExecute(
          connection,
          toNamed(statement),
          statement.values,
        );
        return { rows: answer.rows.map(unpacked), affected: answer.affected };
      };
      let broken = false;
      try {
        // Each statement counts the rows it changed, whatever the server's
        // default: a write that changed none is refused (`changeRow`).
        await sqlServerExecute(
          connection,
          `set nocount off; set lock_timeout ${String(Math.min(row.queryTimeoutMs, LOCK_WAIT_MS))}`,
        );
        await transaction(connection, "begin");
        return await inWrite(
          () =>
            body(async (statement) => (await execute(statement)).rows, execute),
          () => transaction(connection, "commit"),
          () =>
            transaction(connection, "rollback").catch((error: unknown) => {
              broken = true;
              throw error;
            }),
          mapped,
        );
      } catch (error) {
        throw mapped(error);
      } finally {
        release(connection, broken);
      }
    },
    end: () => queue.end(),
  };
}

/** What a failed Oracle read tells the person. */
function oracleReadError(raised: unknown, log: Log): AppError {
  if (raised instanceof AppError) return raised;
  const number = oracleErrorNumber(raised);
  // 942: no such table or view; 904: no such column.
  if (number === 942 || number === 904) {
    return new AppError("source_schema_changed", { cause: raised });
  }
  // 1426: numeric overflow; 1438, 1455: a value past its column's type.
  if (number === 1426 || number === 1438 || number === 1455) {
    return new AppError("source_number_overflow", { cause: raised });
  }
  // 1489: texts joined past what a text holds.
  if (number === 1489) {
    return new AppError("source_text_too_long", { cause: raised });
  }
  const mapped = oracleSourceError(raised);
  if (mapped.code !== "source_unreachable") return mapped;
  log(raised);
  return number > 0
    ? new AppError("source_query_failed", { cause: raised })
    : mapped;
}

/**
 * Connections to an Oracle source, at most its connection limit: the thin
 * driver's own pool would keep its sessions apart from the session set-up
 * each connection needs, so this one keeps idle connections and queues
 * the reads that wait for one, as for SQL Server.
 */
function oracleBackend(row: SourceRow, plaintext: boolean, log: Log): Backend {
  const source = { ...row, engine: "oracle" as const };
  const queue = connectionQueue<OracleConnection>(row.connectionLimit, {
    open: async () => {
      const { connection } = await connectOracle(source, {
        allowPlaintext: plaintext,
      });
      return connection;
    },
    usable: (connection) => connection.isHealthy(),
    close: (connection) => connection.close().catch(() => undefined),
  });
  const { acquire, release } = queue;
  const execute = async (
    connection: OracleConnection,
    statement: Statement,
  ) => {
    const { text, values } = toOracle(statement);
    const answer = await oracleExecute(connection, text, values);
    return { rows: answer.rows.map(unpacked), affected: answer.affected };
  };
  return {
    async read(body, readLog) {
      let connection: OracleConnection;
      try {
        connection = await acquire();
      } catch (error) {
        log(error);
        throw oracleReadError(error, readLog);
      }
      let broken = false;
      const run = async (statement: Statement) =>
        (await execute(connection, statement)).rows;
      try {
        await connection.execute("set transaction read only");
        let result: Awaited<ReturnType<typeof body>>;
        try {
          result = await body(run);
        } catch (error) {
          // ORA-01466: a read-only transaction refuses a table whose
          // definition changed in the last seconds (a field just added).
          // Read once more, in an ordinary transaction.
          if (oracleErrorNumber(error) !== 1466) throw error;
          await connection.rollback();
          result = await body(run);
        }
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback().catch(() => {
          broken = true;
        });
        throw oracleReadError(error, readLog);
      } finally {
        release(connection, broken);
      }
    },
    async write(body, writeLog) {
      let connection: OracleConnection;
      try {
        connection = await acquire();
      } catch (error) {
        log(error);
        throw oracleReadError(error, writeLog);
      }
      const mapped = (error: unknown) =>
        writeError("oracle", error) ?? oracleReadError(error, writeLog);
      let broken = false;
      try {
        return await inWrite(
          () =>
            body(
              async (statement) => (await execute(connection, statement)).rows,
              (statement) => execute(connection, statement),
            ),
          () => connection.commit(),
          () =>
            connection.rollback().catch((error: unknown) => {
              broken = true;
              throw error;
            }),
          mapped,
        );
      } catch (error) {
        throw mapped(error);
      } finally {
        release(connection, broken);
      }
    },
    end: () => queue.end(),
  };
}

export class SourcePools {
  private readonly pools = new Map<string, Entry>();

  constructor(
    private readonly deps: {
      db: Database;
      key: KeyRing;
      settings: SourceSettings;
      log: (error: unknown, message: string) => void;
    },
  ) {}

  private async entry(sourceId: string): Promise<Entry> {
    const row = await this.deps.db
      .selectFrom("sources")
      .selectAll()
      .select(plaintextColumn)
      .where("id", "=", sourceId)
      .executeTakeFirst();
    if (!row) throw new AppError("unknown_source");
    if (!this.deps.settings.allows(row.host)) {
      throw new AppError("source_host_not_allowed", row.host);
    }
    // A source's clear connection is its relaxation, which may change apart.
    const stamp = `${String(row.updatedAt.getTime())}:${String(row.passwordChangedAt.getTime())}:${String(row.allowPlaintext)}`;
    const current = this.pools.get(sourceId);
    if (current?.stamp === stamp) return current;
    if (current) {
      this.pools.delete(sourceId);
      void current.backend.end().catch(() => undefined);
      void current.replica?.end().catch(() => undefined);
    }
    const source: SourceRow = {
      engine: row.engine,
      host: row.host,
      port: row.port,
      database: row.database,
      username: row.username,
      password: decryptSecret(
        row.passwordCiphertext,
        row.passwordNonce,
        this.deps.key,
        "source",
      ),
      tlsCa: row.tlsCa,
      allowPlaintext: row.allowPlaintext,
      connectionLimit: row.connectionLimit,
      queryTimeoutMs: row.queryTimeoutMs,
    };
    const log: Log = (error) =>
      this.deps.log(error, "source connection failed");
    const plaintext =
      this.deps.settings.allowPlaintext || source.allowPlaintext;
    const open = (target: SourceRow): Backend => {
      switch (row.engine) {
        case "postgres":
          return postgresBackend(target, plaintext, log);
        case "mysql":
        case "mariadb":
          return mysqlBackend(target, plaintext, log);
        case "sqlserver":
          return sqlServerBackend(target, plaintext, log);
        case "oracle":
          return oracleBackend(target, plaintext, log);
        default:
          throw new AppError("source_engine_unsupported", row.engine);
      }
    };
    const backend = open(source);
    let replica: Backend | null = null;
    if (row.replicaHost && row.replicaPort) {
      if (!this.deps.settings.allows(row.replicaHost)) {
        throw new AppError("source_host_not_allowed", row.replicaHost);
      }
      const replicaPassword =
        row.replicaPasswordCiphertext && row.replicaPasswordNonce
          ? decryptSecret(
              row.replicaPasswordCiphertext,
              row.replicaPasswordNonce,
              this.deps.key,
              "source",
            )
          : source.password;
      replica = open({
        ...source,
        host: row.replicaHost,
        port: row.replicaPort,
        database: row.replicaDatabase ?? row.database,
        username: row.replicaUsername ?? row.username,
        password: replicaPassword,
      });
    }
    const entry = { backend, replica, stamp, engine: row.engine };
    this.pools.set(sourceId, entry);
    return entry;
  }

  /**
   * Runs `body` against the source in one read-only transaction: on its
   * replica when it has one, unless the read asks for the primary.
   */
  async read<T>(
    sourceId: string,
    body: (run: Run) => Promise<T>,
    options: { primary?: boolean } = {},
  ): Promise<T> {
    const { backend, replica, engine } = await this.entry(sourceId);
    const runRead = (target: Backend) =>
      measureSource({ id: sourceId, engine }, "read", () =>
        target.read(body, (cause) =>
          this.deps.log(cause, "source read failed"),
        ),
      );
    if (!replica || options.primary) return runRead(backend);
    try {
      return await runRead(replica);
    } catch (error) {
      // A replica that cannot be reached hands the read to the primary. One
      // that ran out of time does not: the same query would load the
      // primary as long, which the replica is there to spare.
      if (error instanceof AppError && error.code === "source_unreachable") {
        this.deps.log(error, "source replica unreachable; reading primary");
        return runRead(backend);
      }
      throw error;
    }
  }

  /**
   * Runs `body` against the source in one read-write transaction. When it
   * fails, `wasRolledBack` tells whether nothing changed.
   */
  async write<T>(sourceId: string, body: WriteBody<T>): Promise<T> {
    const { backend, engine } = await this.entry(sourceId);
    return measureSource({ id: sourceId, engine }, "write", () =>
      backend.write(body, (cause) =>
        this.deps.log(cause, "source write failed"),
      ),
    );
  }

  /**
   * The rows of a table of a store that speaks no SQL (ADR 0088), a page
   * at a time, over a connection of its own that closes with the last
   * page, or when the reader stops.
   */
  async *copyRows(
    sourceId: string,
    request: CopyRequest,
  ): AsyncGenerator<CopyRow[], void, void> {
    const row = await this.deps.db
      .selectFrom("sources")
      .selectAll()
      .select(plaintextColumn)
      .where("id", "=", sourceId)
      .executeTakeFirst();
    if (!row) throw new AppError("unknown_source");
    if (!isCopySourceEngine(row.engine)) {
      throw new AppError("source_engine_unsupported", row.engine);
    }
    if (!this.deps.settings.allows(row.host)) {
      throw new AppError("source_host_not_allowed", row.host);
    }
    const pages = copyConnector(row.engine).rows(
      {
        engine: row.engine,
        host: row.host,
        port: row.port,
        database: row.database,
        username: row.username,
        password: decryptSecret(
          row.passwordCiphertext,
          row.passwordNonce,
          this.deps.key,
          "source",
        ),
        tlsCa: row.tlsCa,
        allowPlaintext: row.allowPlaintext,
        queryTimeoutMs: row.queryTimeoutMs,
      },
      {
        allowPlaintext: this.deps.settings.allowPlaintext || row.allowPlaintext,
      },
      request,
    );
    try {
      for (;;) {
        const next = await measureSource(
          { id: sourceId, engine: row.engine },
          "read",
          () => pages.next(),
        );
        if (next.done) return;
        yield next.value;
      }
    } catch (error) {
      // The driver's own error, when the connector kept it as the cause.
      this.deps.log(
        error instanceof AppError && error.cause ? error.cause : error,
        "source copy failed",
      );
      throw error;
    } finally {
      await pages.return();
    }
  }

  /** Closes a source's pool, as when it is deleted. */
  async forget(sourceId: string): Promise<void> {
    const current = this.pools.get(sourceId);
    this.pools.delete(sourceId);
    await current?.backend.end().catch(() => undefined);
    await current?.replica?.end().catch(() => undefined);
  }

  async close(): Promise<void> {
    const all = [...this.pools.values()];
    this.pools.clear();
    await Promise.allSettled(
      all.flatMap((entry) => [
        entry.backend.end(),
        ...(entry.replica ? [entry.replica.end()] : []),
      ]),
    );
  }
}

let current: SourcePools | undefined;

/** Set once at start; reads of external tables go through it. */
export function setSourcePools(pools: SourcePools | undefined): void {
  current = pools;
}

export function sourcePools(): SourcePools {
  if (!current) throw new Error("Source pools not started");
  return current;
}
