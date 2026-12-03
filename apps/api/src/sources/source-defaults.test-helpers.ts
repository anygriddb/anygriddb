/**
 * What a client database's administrator may set for the account a source
 * signs in with, other than what the dialects expect: another calendar,
 * language, territory, date style, sort and comparison, zone, length
 * semantics, character set, SQL modes, float digits, string escapes, rows
 * a select returns, isolation, commits. Each engine's session set-up
 * (`sources/pools.ts`, `sources/mysql.ts`, `sources/oracle.ts`) must undo
 * every one that changes what a statement means or what it answers.
 */

/** Oracle: a logon trigger on the account's schema. Run it as SYSTEM. */
export function oracleSkewedDefaults(account: string): string {
  const session = [
    "alter session set nls_territory = 'FRANCE'",
    "nls_language = 'FRENCH'",
    "nls_calendar = 'Thai Buddha'",
    "nls_sort = 'FRENCH_M_AI'",
    "nls_comp = 'LINGUISTIC'",
    "nls_numeric_characters = ', '",
    "nls_date_format = 'DD/MM/RR'",
    "nls_timestamp_format = 'DD/MM/RR HH24:MI:SSXFF'",
    "nls_timestamp_tz_format = 'DD/MM/RR HH24:MI:SSXFF TZR'",
    "time_zone = 'Asia/Kolkata'",
    "nls_length_semantics = 'BYTE'",
    "cursor_sharing = 'FORCE'",
  ].join(" ");
  return `create or replace trigger ${account}_defaults after logon on ${account}.schema begin execute immediate q'[${session}]'; end;`;
}

/** SQL modes that change what a statement means, on both servers. */
const MYSQL_MODES = [
  "HIGH_NOT_PRECEDENCE",
  "IGNORE_SPACE",
  "NO_UNSIGNED_SUBTRACTION",
  "REAL_AS_FLOAT",
  "ALLOW_INVALID_DATES",
  "NO_AUTO_VALUE_ON_ZERO",
  "PAD_CHAR_TO_FULL_LENGTH",
];

/**
 * MySQL and MariaDB: the server's `init_connect`, which every account
 * without an administrator's privilege runs at sign-in (root does not).
 * Run it as root.
 */
export function mysqlSkewedDefaults(engine: "mysql" | "mariadb"): string {
  const modes = [
    ...MYSQL_MODES,
    ...(engine === "mysql"
      ? ["TIME_TRUNCATE_FRACTIONAL"]
      : ["EMPTY_STRING_IS_NULL", "SIMULTANEOUS_ASSIGNMENT"]),
  ].join(",");
  return `set global init_connect = 'set session sql_mode = ''${modes}'', time_zone = ''+05:30'', div_precision_increment = 0, sql_select_limit = 2, autocommit = 0; set names latin1'`;
}

/** PostgreSQL: the role's settings in the client's database. */
export function postgresSkewedDefaults(
  role: string,
  database: string,
): string[] {
  return [
    "datestyle = 'SQL, DMY'",
    "intervalstyle = 'sql_standard'",
    "timezone = 'Asia/Kolkata'",
    "extra_float_digits = 0",
    "bytea_output = 'escape'",
    "standard_conforming_strings = off",
    "default_transaction_isolation = 'serializable'",
    "transform_null_equals = on",
    "client_encoding = 'LATIN1'",
  ].map(
    (setting) => `alter role ${role} in database ${database} set ${setting}`,
  );
}

/** SQL Server: the login's default language, its date order and first day. */
export function sqlServerSkewedDefaults(login: string): string {
  return `alter login ${login} with default_language = French`;
}
