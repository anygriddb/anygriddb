import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { accountFor, percentile, summarizeLatencies } from "./load.mjs";

describe("percentile", () => {
  it("returns null for an empty series", () => {
    assert.equal(percentile([], 50), null);
  });

  it("returns the only sample", () => {
    assert.equal(percentile([12], 95), 12);
  });

  it("interpolates between ranks", () => {
    const samples = [10, 20, 30, 40];
    assert.equal(percentile(samples, 50), 25);
  });
});

describe("summarizeLatencies", () => {
  it("fills p50/p95 for a known series", () => {
    const summary = summarizeLatencies([10, 20, 30, 40, 50]);
    assert.equal(summary.count, 5);
    assert.equal(summary.min, 10);
    assert.equal(summary.max, 50);
    assert.equal(summary.p50, 30);
    assert.ok(summary.p95 >= 40);
  });
});

describe("accountFor", () => {
  const account = {
    email: "vps@example.com",
    baseId: "b",
    tableId: "t",
    token: "ag_x",
  };

  it("makes the account once, then takes it back for the same instance", async () => {
    const path = join(
      mkdtempSync(join(tmpdir(), "vps-")),
      "entry-account.json",
    );
    let made = 0;
    const make = async () => {
      made += 1;
      return account;
    };
    assert.deepEqual(
      await accountFor("https://localhost:3100", path, make),
      account,
    );
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const again = await accountFor("https://localhost:3100", path, make);
    assert.equal(again.token, "ag_x");
    assert.equal(made, 1);
  });

  it("makes a new one for another instance than the one it kept", async () => {
    const path = join(
      mkdtempSync(join(tmpdir(), "vps-")),
      "entry-account.json",
    );
    await accountFor("https://localhost:3100", path, async () => account);
    const other = { ...account, token: "ag_y" };
    const got = await accountFor(
      "https://localhost:3200",
      path,
      async () => other,
    );
    assert.equal(got.token, "ag_y");
    assert.equal(
      JSON.parse(readFileSync(path, "utf8")).baseUrl,
      "https://localhost:3200",
    );
  });
});
