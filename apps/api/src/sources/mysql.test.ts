import { describe, expect, it } from "vitest";
import {
  isAdministrator,
  mysqlSession,
  mysqlSourceError,
  mysqlTls,
  serverFlavor,
} from "./mysql.js";

describe("isAdministrator", () => {
  it("tells a reader's grants from an administrator's", () => {
    expect(isAdministrator(["GRANT  USAGE\n ON *.*  TO `app`@`%`"])).toBe(
      false,
    );
    expect(isAdministrator(["GRANT ALL ON `shop`.* TO `app`@`%`"])).toBe(false);
    // Rows of every database are the server's own too.
    expect(isAdministrator(["GRANT SELECT, INSERT ON *.* TO `app`@`%`"])).toBe(
      true,
    );
    expect(isAdministrator(["GRANT  SELECT\n ON *.*  TO `app`@`%`"])).toBe(
      true,
    );
    expect(isAdministrator(["GRANT ALL PRIVILEGES ON *.* TO `a`@`%`"])).toBe(
      true,
    );
    expect(isAdministrator(["GRANT SELECT, SUPER ON *.* TO `a`@`%`"])).toBe(
      true,
    );
    expect(
      isAdministrator(["GRANT SELECT ON *.* TO `a`@`%` WITH GRANT OPTION"]),
    ).toBe(true);
  });

  it.each([
    ["spaces", `GRANT a${" ".repeat(200_000)}x`],
    ["brackets", `GRANT SELECT ${"(".repeat(200_000)} ON *.* TO \`a\`@\`%\``],
  ])("reads a line of %s built to slow it in one pass", (_name, line) => {
    const started = performance.now();
    isAdministrator([line]);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("serverFlavor", () => {
  it("tells MySQL from MariaDB, and whether it is recent enough", () => {
    expect(serverFlavor("8.4.3")).toEqual({ engine: "mysql", supported: true });
    expect(serverFlavor("8.0.16")).toEqual({
      engine: "mysql",
      supported: true,
    });
    // 8.0.14 and 8.0.15 have no view of the check constraints a list of
    // tables reads: they were taken, and no table of theirs could be listed.
    expect(serverFlavor("8.0.15").supported).toBe(false);
    expect(serverFlavor("8.0.14").supported).toBe(false);
    expect(serverFlavor("8.0.13").supported).toBe(false);
    expect(serverFlavor("5.7.44").supported).toBe(false);
    expect(serverFlavor("11.4.4-MariaDB-ubu2404")).toEqual({
      engine: "mariadb",
      supported: true,
    });
    expect(serverFlavor("10.5.27-MariaDB").supported).toBe(false);
  });
});

describe("mysqlSession", () => {
  it("sets the session's modes and character set in place of the server's", () => {
    const session = mysqlSession({ engine: "mysql", queryTimeoutMs: 15_000 });
    expect(session).toMatch(
      /^set names utf8mb4 collate utf8mb4_unicode_ci, sql_mode = 'ANSI_QUOTES,PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES,[A-Z_,]+',/,
    );
    // Nothing the server or its init_connect set is kept: no mode that
    // changes what a statement means, every row a select asks for.
    expect(session).not.toContain("@@");
    expect(session).not.toMatch(/EMPTY_STRING_IS_NULL|HIGH_NOT_PRECEDENCE/);
    expect(session).toContain("sql_select_limit = 18446744073709551615");
    expect(session).toContain("max_execution_time = 15000");
    expect(session).toContain("lock_wait_timeout = 15,");
  });

  it("limits each engine's statements its own way, and a lock to the shorter wait", () => {
    const session = mysqlSession(
      { engine: "mariadb", queryTimeoutMs: 500 },
      10_000,
    );
    expect(session).toContain("max_statement_time = 0.5");
    expect(session).not.toContain("max_execution_time");
    // A lock waits a whole second at least.
    expect(session).toContain("innodb_lock_wait_timeout = 1,");
    expect(
      mysqlSession({ engine: "mysql", queryTimeoutMs: 60_000 }, 10_000),
    ).toContain("lock_wait_timeout = 10,");
  });
});

describe("mysqlTls", () => {
  it("verifies the chain and the name, with or without a pasted authority", () => {
    expect(mysqlTls("PEM")).toEqual({
      rejectUnauthorized: true,
      verifyIdentity: true,
      ca: "PEM",
    });
    expect(mysqlTls(null)).toEqual({
      rejectUnauthorized: true,
      verifyIdentity: true,
      ca: undefined,
    });
  });
});

describe("mysqlSourceError", () => {
  /** A server's error as mysql2 raises it: MariaDB's codes it cannot name. */
  const raised = (errno: number, code?: string) =>
    Object.assign(new Error("refused"), { errno, code, sqlState: "HY000" });

  it("says a statement ran out of time on either engine, or waited too long on a lock", () => {
    for (const error of [
      raised(3024, "ER_QUERY_TIMEOUT"),
      raised(1969),
      raised(1205, "ER_LOCK_WAIT_TIMEOUT"),
      Object.assign(new Error("Query inactivity timeout"), {
        code: "PROTOCOL_SEQUENCE_TIMEOUT",
      }),
    ]) {
      expect(mysqlSourceError(error).code).toBe("source_timeout");
    }
  });

  it("does not take another refusal for one", () => {
    expect(mysqlSourceError(raised(1146, "ER_NO_SUCH_TABLE")).code).toBe(
      "source_unreachable",
    );
    expect(mysqlSourceError(raised(1045, "ER_ACCESS_DENIED_ERROR")).code).toBe(
      "source_auth_failed",
    );
  });
});
