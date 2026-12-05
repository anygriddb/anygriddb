import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const script = join(root, "scripts", "shuffled-passes.sh");

/**
 * A `pnpm` that writes the seed of each pass it is asked to play, and fails
 * the pass whose seed is in FAKE_FAIL_SEED.
 */
const FAKE_PNPM = `#!/bin/sh
for argument in "$@"; do
  case "$argument" in
    --sequence.seed=*) seed="\${argument#--sequence.seed=}" ;;
  esac
done
echo "$seed" >>"$FAKE_SEEDS"
[ "$seed" != "\${FAKE_FAIL_SEED:-}" ]
`;

let dir;
let runs = 0;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "ag-shuffled-"));
  await writeFile(join(dir, "pnpm"), FAKE_PNPM);
  await chmod(join(dir, "pnpm"), 0o755);
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The script's status, what it said, and the seeds its passes played. */
async function play(args, failSeed = "") {
  runs += 1;
  const seeds = join(dir, `seeds-${runs}`);
  await writeFile(seeds, "");
  // Neither GITHUB_ACTIONS nor GITHUB_STEP_SUMMARY: under CI, the test
  // would write into its own job's summary.
  const run = spawnSync(script, args, {
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_SEEDS: seeds,
      FAKE_FAIL_SEED: failSeed,
    },
  });
  const played = (await readFile(seeds, "utf8")).split("\n").filter(Boolean);
  return { status: run.status, said: run.stdout + run.stderr, played };
}

describe("shuffled passes", () => {
  it("plays each pass on the next seed, and passes when each did", async () => {
    const { status, said, played } = await play(["3", "41", "test", "tests"]);
    assert.equal(status, 0);
    assert.deepEqual(played, ["41", "42", "43"]);
    assert.match(said, /test passed 3 times/);
  });

  it("plays every pass after one failed, and fails naming its seed", async () => {
    const { status, said, played } = await play(
      ["3", "7", "test", "files"],
      "8",
    );
    assert.equal(status, 1);
    assert.deepEqual(played, ["7", "8", "9"]);
    assert.match(said, /failed with the seeds: 8\./);
    assert.match(said, /--sequence\.shuffle\.files --sequence\.seed=8/);
  });

  it("refuses a count or a seed bash would not read as written", async () => {
    for (const args of [
      ["0", "1", "test", "tests"],
      ["08", "1", "test", "tests"],
      ["010", "1", "test", "tests"],
      ["1x", "1", "test", "tests"],
      ["$(id)", "1", "test", "tests"],
      ["2", "07", "test", "tests"],
      ["2", "a[$(id)]", "test", "tests"],
      ["2", "1234567890123456", "test", "tests"],
    ]) {
      const { status, played } = await play(args);
      assert.equal(status, 2, args.join(" "));
      assert.deepEqual(played, [], args.join(" "));
    }
  });

  it("refuses an order other than tests or files, and a task's odd name", async () => {
    for (const args of [
      ["1", "1", "test", "all"],
      ["1", "1", "test;id", "tests"],
    ]) {
      const { status, played } = await play(args);
      assert.equal(status, 2, args.join(" "));
      assert.deepEqual(played, [], args.join(" "));
    }
  });
});
