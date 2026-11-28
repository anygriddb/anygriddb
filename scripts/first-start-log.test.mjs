import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const script = join(root, "scripts", "first-start-log.sh");

/** What the script finds in a log: its status and the lines it printed. */
function judged(log) {
  const run = spawnSync(script, { input: log, encoding: "utf8" });
  return { loud: run.status === 0, said: run.stdout.trim() };
}

const STARTED = [
  "2026-11-28 19:43:13.100 UTC [1] LOG:  starting PostgreSQL 18.1",
  "2026-11-28 19:43:14.010 UTC [1] LOG:  database system is ready to accept connections",
].join("\n");

describe("PostgreSQL's log of a first start", () => {
  it("is quiet though the probe knocked while the cluster started", () => {
    const log = `${STARTED}\n2026-11-28 19:43:13.962 UTC [124] FATAL:  the database system is starting up\n`;
    assert.deepEqual(judged(log), { loud: false, said: "" });
    assert.deepEqual(judged(`${STARTED}\n`), { loud: false, said: "" });
  });

  it("says any other warning or error, a fatal one included", () => {
    for (const line of [
      '2026-11-28 19:43:13.962 UTC [124] FATAL:  password authentication failed for user "anygriddb"',
      '2026-11-28 19:43:13.962 UTC [124] ERROR:  relation "users" does not exist',
      "2026-11-28 19:43:13.962 UTC [1] WARNING:  could not open statistics file",
      'initdb: warning: enabling "trust" authentication for local connections',
    ]) {
      assert.deepEqual(judged(`${STARTED}\n${line}\n`), {
        loud: true,
        said: line,
      });
    }
  });
});
