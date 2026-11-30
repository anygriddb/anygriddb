/**
 * scripts/database-dump.sh (ADR 0160) on a real PostgreSQL, where an
 * administrator of the database added what AnyGridDB's owner may not read
 * or may not make: what the backup, the restore and the PostgreSQL upgrade
 * scripts share.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const exec = promisify(execFile);
const helper = fileURLToPath(
  new URL("../../../scripts/database-dump.sh", import.meta.url),
);

/** A name made to read as another entry of the dump's list. */
const FORGED = "notes\n9; 9 9 EXTENSION - pg_trgm ";

describe("the dump of a database someone else added to", () => {
  let container: StartedPostgreSqlContainer;
  let folder = "";

  /** Runs `script` with the helper, its stack standing on the container. */
  async function bash(script: string): Promise<string> {
    const { stdout } = await exec(
      "bash",
      [
        "-c",
        `set -euo pipefail
. "$HELPER"
stack() { shift 3; docker exec -i "$CONTAINER" "$@"; }
compose=(stack)
read_dump() { cat "$DUMP"; }
admin="$(docker exec "$CONTAINER" psql -X -At -U postgres -c "$SUPERUSER_SQL")"
${script}`,
      ],
      {
        env: {
          ...process.env,
          HELPER: helper,
          CONTAINER: container.getId(),
          DUMP: join(folder, "database.dump"),
        },
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return stdout.trim();
  }

  async function ask(database: string, sql: string): Promise<string> {
    const { output, exitCode } = await container.exec([
      "psql",
      ...["-X", "-At", "-v", "ON_ERROR_STOP=1"],
      ...["-U", "postgres", "-d", database, "-c", sql],
    ]);
    if (exitCode !== 0) throw new Error(output);
    return output.trim();
  }

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "ag-dump-"));
    container = await new PostgreSqlContainer("postgres:18")
      .withUsername("postgres")
      .start();
    // An extension that keeps rows of its own, as PostGIS keeps its
    // reference systems: a dump holds them, not their table.
    const made = await container.exec(
      [
        "sh",
        "-c",
        `cd /usr/share/postgresql/18/extension
printf '%s\\n' "default_version = '1.0'" 'relocatable = true' >keeps_rows.control
printf '%s\\n' "create table kept_rows (n integer, label text);" \
  "create sequence kept_numbers;" \
  "select pg_extension_config_dump('kept_rows', '');" \
  "select pg_extension_config_dump('kept_numbers', '');" >keeps_rows--1.0.sql`,
      ],
      { user: "root" },
    );
    if (made.exitCode !== 0) throw new Error(made.output);
    await ask(
      "postgres",
      "create role anygriddb login nosuperuser createdb password 'x'",
    );
    await ask("postgres", "create database store owner anygriddb");
    await ask("store", "alter schema public owner to anygriddb");
    await ask(
      "store",
      `set role anygriddb; create schema ag_sync; create table things as select 1 as n; create table "${FORGED}" as select 2 as n`,
    );
    // The owner's own rows and sequences, in each way a table has one.
    await ask(
      "store",
      `set role anygriddb;
create table numbered (id integer generated always as identity, label text);
insert into numbered (label) values ('a'), ('b'), ('c');
create table counted (id serial, label text);
insert into counted (label) values ('a'), ('b');
create sequence alone;
select setval('alone', 9);
create table parts (n integer) partition by range (n);
create table parts_low partition of parts for values from (0) to (10);
insert into parts values (4)`,
    );
    for (const sql of [
      "create extension pg_stat_statements",
      "create schema extensions",
      "create extension pg_trgm schema extensions",
      "create view report as select userid from pg_stat_statements",
      "create schema reporting",
      "create table reporting.facts as select generate_series(1, 3) as n",
      "create function reporting.on_ddl() returns event_trigger language plpgsql as 'begin end'",
      "create event trigger watch on ddl_command_end execute function reporting.on_ddl()",
      "create publication cdc for all tables",
      "create extension keeps_rows schema extensions",
      "insert into extensions.kept_rows values (7, 'theirs')",
      "select setval('extensions.kept_numbers', 42)",
      "create extension postgres_fdw",
      "create server far foreign data wrapper postgres_fdw",
    ]) {
      await ask("store", sql);
    }
  }, 180_000);

  afterAll(async () => {
    await container.stop();
    await rm(folder, { recursive: true, force: true });
  });

  it("is made whole by a role that reads everything and changes nothing", async () => {
    // Twice: as two backups in a row do.
    for (let run = 0; run < 2; run += 1) {
      await bash(`docker exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 \\
  -U "$admin" -d store <<<"$BACKUP_ROLE_SQL"
docker exec "$CONTAINER" pg_dump -U "$BACKUP_ROLE" -d store \\
  --format=custom --no-subscriptions >"$DUMP"`);
    }
    expect(
      await ask(
        "store",
        "select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolpassword is null from pg_authid where rolname = 'anygriddb_backup'",
      ),
    ).toBe("f|f|f|t|t");
    expect(
      await ask(
        "store",
        "select has_table_privilege('anygriddb_backup', 'reporting.facts', 'select'), has_table_privilege('anygriddb_backup', 'things', 'insert, update, delete, truncate')",
      ),
    ).toBe("t|f");
    const listed = await bash(
      `docker exec -i "$CONTAINER" pg_restore -l <"$DUMP"`,
    );
    expect(listed).toContain("TABLE DATA reporting facts");
  });

  it("is restored by the owner, but for what only a superuser makes, which is named", async () => {
    await ask(
      "postgres",
      "create database restored owner anygriddb template template0",
    );
    const said = await bash(`sort_dump "$admin" postgres
restore_dump "$admin" anygriddb restored >/dev/null
say_left_out
forget_dump
docker exec "$CONTAINER" sh -c 'ls -d /tmp/anygriddb-dump-lists 2>/dev/null || echo none'`);
    expect(said.split("\n")).toEqual([
      "Left out, for an administrator of the database to make again:",
      "  SERVER - far postgres",
      "  PUBLICATION - cdc postgres",
      "  EVENT TRIGGER - watch postgres",
      "none",
    ]);
    expect(
      await ask(
        "restored",
        "select string_agg(e.extname || ' ' || n.nspname, ', ' order by e.extname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname <> 'plpgsql'",
      ),
    ).toBe(
      "keeps_rows extensions, pg_stat_statements public, pg_trgm extensions, postgres_fdw public",
    );
    expect(
      await ask(
        "restored",
        "select n, label, (select last_value from extensions.kept_numbers) from extensions.kept_rows",
      ),
    ).toBe("7|theirs|42");
    expect(
      await ask(
        "restored",
        `select (select n from things), (select n from "${FORGED}"), (select count(*) from reporting.facts), to_regclass('report') is not null`,
      ),
    ).toBe("1|2|3|t");
    expect(
      await ask(
        "restored",
        "select (select count(*) from numbered), (select last_value from numbered_id_seq), (select count(*) from counted), (select last_value from counted_id_seq), (select last_value from alone), (select n from parts_low)",
      ),
    ).toBe("3|3|2|2|9|4");
    // What is the owner's, and what the superuser's alone.
    expect(
      await ask(
        "restored",
        "select string_agg(distinct pg_get_userbyid(relowner), ', ') from pg_class where relkind in ('r', 'v', 'p', 'S') and relnamespace in ('public'::regnamespace, 'reporting'::regnamespace) and relname not like 'pg_stat_statements%'",
      ),
    ).toBe("anygriddb");
    expect(
      await ask(
        "restored",
        "select (select count(*) from pg_event_trigger), (select count(*) from pg_publication), (select count(*) from pg_foreign_server)",
      ),
    ).toBe("0|0|0");
  });

  it("names the extensions the server lacks, before anything is restored", async () => {
    const control = "/usr/share/postgresql/18/extension/pg_trgm.control";
    await container.exec(["mv", control, "/tmp/kept"], { user: "root" });
    try {
      expect(await bash(`sort_dump "$admin" postgres; forget_dump`)).toBe(
        "pg_trgm",
      );
    } finally {
      await container.exec(["mv", "/tmp/kept", control], { user: "root" });
    }
  });
});
