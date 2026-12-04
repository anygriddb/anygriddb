import {
  createDb,
  DatabaseNewer,
  DatabaseUnreachable,
  grantRuntimeRole,
  migrateDb,
} from "@anygriddb/db";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertPrepared,
  assertSessionConnection,
  DatabaseNotPrepared,
  PooledConnection,
  signsInAsOwner,
} from "./database-start.js";
import { createTestDatabase } from "./test-database.js";

describe("what a process checks of its database at the start", () => {
  let application: pg.Pool;
  let owner: pg.Pool;
  let close: (() => Promise<void>) | undefined;
  let ownerUrl = "";
  let applicationUrl = "";

  beforeAll(async () => {
    const created = await createTestDatabase("database_start");
    application = created.pool;
    owner = created.owner.pool;
    ownerUrl = created.owner.url;
    applicationUrl = created.url;
    close = created.close;
  });

  afterAll(async () => {
    await close?.();
  });

  it("tells the owner from the role that owns nothing", async () => {
    expect(await signsInAsOwner(owner)).toBe(true);
    expect(await signsInAsOwner(application)).toBe(false);
  });

  it("takes connections that keep their session", async () => {
    await expect(assertSessionConnection(application)).resolves.toBeUndefined();
    // The connection that listened goes back to the pool listening to nothing.
    const { rows } = await application.query<{ channels: string }>(
      "select count(*) as channels from pg_listening_channels()",
    );
    expect(rows[0]?.channels).toBe("0");
  });

  it("refuses connections where what one sends does not reach another", async () => {
    // Behind a pooler that lends a server for each transaction, the sender
    // is lent a session the listener is not on: as here, where it is lent
    // one of another database, whose notices never reach this one.
    const elsewhere = new URL(ownerUrl);
    elsewhere.pathname = "/postgres";
    const other = new pg.Pool({
      connectionString: elsewhere.toString(),
      max: 1,
    });
    let lent = 0;
    const pooler = {
      connect: () =>
        (lent += 1) === 1 ? application.connect() : other.connect(),
    };
    try {
      await expect(assertSessionConnection(pooler, 500)).rejects.toThrow(
        PooledConnection,
      );
    } finally {
      await other.end();
    }
  });

  it("takes a database at this version", async () => {
    await expect(assertPrepared(application)).resolves.toBeUndefined();
  });

  it("refuses one a migration behind, and says what to run", async () => {
    const { rows } = await owner.query<{ name: string; checksum: string }>(
      "delete from schema_migrations where name = (select max(name) from schema_migrations) returning name, checksum",
    );
    try {
      await expect(assertPrepared(application)).rejects.toThrow(
        DatabaseNotPrepared,
      );
      await expect(assertPrepared(application)).rejects.toThrow(
        /anygriddb database prepare/,
      );
    } finally {
      await owner.query(
        "insert into schema_migrations (name, checksum) values ($1, $2)",
        [rows[0]?.name, rows[0]?.checksum],
      );
    }
  });

  // The application's role checks, the owner's migrator refuses: the same.
  const starts = () => [
    () => assertPrepared(application),
    () => migrateDb(owner),
  ];

  it("refuses one a newer version brought further, whoever signs in", async () => {
    await owner.query(
      "insert into schema_migrations (name, checksum) values ('9999_from_a_newer_version', 'x')",
    );
    try {
      for (const start of starts()) {
        await expect(start()).rejects.toThrow(DatabaseNewer);
        await expect(start()).rejects.toThrow(/9999_from_a_newer_version/);
      }
    } finally {
      await owner.query(
        "delete from schema_migrations where name = '9999_from_a_newer_version'",
      );
    }
    await expect(assertPrepared(application)).resolves.toBeUndefined();
  });

  it("refuses one whose migration changed after it ran, whoever signs in", async () => {
    const { rows } = await owner.query<{ name: string; checksum: string }>(
      "select name, checksum from schema_migrations order by name desc limit 1",
    );
    const [last] = rows;
    await owner.query(
      "update schema_migrations set checksum = 'changed' where name = $1",
      [last?.name],
    );
    try {
      for (const start of starts()) {
        await expect(start()).rejects.toThrow(/changed after it was applied/);
      }
    } finally {
      await owner.query(
        "update schema_migrations set checksum = $2 where name = $1",
        [last?.name, last?.checksum],
      );
    }
    await expect(assertPrepared(application)).resolves.toBeUndefined();
  });

  it("gives no application rights to a role that owns the tables", async () => {
    const { rows } = await owner.query<{ me: string }>(
      "select current_user as me",
    );
    await expect(grantRuntimeRole(owner, rows[0]?.me ?? "")).rejects.toThrow(
      /owns the tables/,
    );
  });

  it("tells a connection the server refused from a statement it refused", async () => {
    const wrong = new URL(applicationUrl);
    wrong.password = "not-the-password";
    const refused = createDb(wrong.toString());
    const reached = createDb(applicationUrl);
    try {
      const signIn: unknown = await sql`select 1`.execute(refused.db).then(
        () => null,
        (error: unknown) => error,
      );
      expect(signIn).toBeInstanceOf(DatabaseUnreachable);
      const statement: unknown = await sql`select * from no_such_table`
        .execute(reached.db)
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(statement).toMatchObject({ code: "42P01" });
      expect(statement).not.toBeInstanceOf(DatabaseUnreachable);
    } finally {
      await refused.close();
      await reached.close();
    }
  });
});
