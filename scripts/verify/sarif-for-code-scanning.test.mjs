import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sarifOf, scannedPath } from "./sarif-for-code-scanning.mjs";

describe("scannedPath", () => {
  it("maps an https address to a path under scanned/", () => {
    assert.equal(
      scannedPath("https://verify.example.test:8443/sign-in"),
      "scanned/verify.example.test:8443/sign-in",
    );
  });

  it("maps the site's root to index and drops query and fragment", () => {
    assert.equal(
      scannedPath("https://verify.example.test/?q=1#top"),
      "scanned/verify.example.test/index",
    );
  });

  it("leaves relative paths and other schemes alone", () => {
    assert.equal(scannedPath("apps/web/page.tsx"), null);
    assert.equal(scannedPath("file:///tmp/report.json"), null);
    assert.equal(scannedPath("not a uri"), null);
  });
});

describe("sarifOf", () => {
  const SITE = "https://verify.example.test:8443";
  const report = (alerts) => ({ site: [{ "@name": SITE, alerts }] });
  const results = (alerts, rules = new Map()) =>
    sarifOf(report(alerts), rules).runs[0].results;

  it("keeps what fails and what warns with no rule, at paths under scanned/", () => {
    const sarif = sarifOf(
      report([
        {
          pluginid: "40018",
          alertRef: "40018",
          name: "SQL Injection",
          riskcode: "3",
          confidence: "2",
          instances: [
            { uri: `${SITE}/api/v1/rows?q=1`, method: "GET" },
            { uri: `${SITE}/sign-in`, method: "POST" },
          ],
        },
        {
          pluginid: "10015",
          alertRef: "10015",
          name: "Re-examine Cache-control Directives",
          riskcode: "1",
          confidence: "2",
          instances: [{ uri: `${SITE}/`, method: "GET" }],
        },
      ]),
      new Map(),
    );
    const run = sarif.runs[0];
    assert.equal(sarif.version, "2.1.0");
    assert.deepEqual(
      run.tool.driver.rules.map((rule) => rule.id),
      ["40018", "10015"],
    );
    assert.deepEqual(
      run.results.map((result) => [result.ruleId, result.level]),
      [
        ["40018", "error"],
        ["10015", "warning"],
      ],
    );
    assert.deepEqual(run.results[0].locations[0], {
      physicalLocation: {
        artifactLocation: {
          uri: "scanned/verify.example.test:8443/api/v1/rows",
          description: { text: `GET ${SITE}/api/v1/rows?q=1` },
        },
      },
    });
    assert.equal(
      run.results[1].locations[0].physicalLocation.artifactLocation.uri,
      "scanned/verify.example.test:8443/index",
    );
    // Code scanning refuses any location whose scheme is not the checkout's.
    assert.doesNotMatch(JSON.stringify(run.results), /"uri":\s*"https?:/);
  });

  it("leaves out what a rule accepts with its reason, and what is ignored", () => {
    const kept = results(
      [
        { pluginid: "10055", alertRef: "10055-6", riskcode: "2" },
        { pluginid: "10049", alertRef: "10049", riskcode: "0" },
        {
          pluginid: "40035",
          alertRef: "40035",
          riskcode: "2",
          confidence: "0",
        },
        { pluginid: "10038", alertRef: "10038", riskcode: "2" },
        { pluginid: "10015", alertRef: "10015", riskcode: "1" },
      ],
      new Map([
        ["10055-6", "WARN"],
        ["10038", "IGNORE"],
        ["10015", "FAIL"],
      ]),
    );
    assert.deepEqual(
      kept.map((result) => [result.ruleId, result.level]),
      [["10015", "error"]],
    );
  });

  it("places an alert of the whole site at its root, and keeps ten places at most", () => {
    const [whole, many] = results([
      { pluginid: "10035", alertRef: "10035-1", riskcode: "1", instances: [] },
      {
        pluginid: "10021",
        alertRef: "10021",
        riskcode: "1",
        instances: Array.from({ length: 12 }, (_, n) => ({
          uri: `${SITE}/page-${String(n)}`,
        })),
      },
    ]);
    assert.equal(
      whole.locations[0].physicalLocation.artifactLocation.uri,
      "scanned/verify.example.test:8443/index",
    );
    assert.equal(many.locations.length, 10);
  });

  it("gives code scanning nothing when nothing fails or warns unexplained", () => {
    const sarif = sarifOf({ site: [] }, new Map());
    assert.deepEqual(sarif.runs[0].results, []);
    assert.deepEqual(sarif.runs[0].tool.driver.rules, []);
  });
});
