import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fuzzVerdict,
  loadVerdict,
  parseRules,
  tlsVerdict,
  zapDecision,
  zapVerdict,
} from "./verdicts.mjs";

const protocols = [
  { id: "SSLv2", severity: "OK", finding: "not offered" },
  { id: "SSLv3", severity: "OK", finding: "not offered" },
  { id: "TLS1", severity: "INFO", finding: "not offered" },
  { id: "TLS1_1", severity: "INFO", finding: "not offered" },
  { id: "TLS1_2", severity: "OK", finding: "offered" },
];
const suite = (hex, name) => ({
  id: `cipher-tls1_2_${hex}`,
  severity: "OK",
  finding: `TLSv1.2   ${hex}   ${name}     ECDH 253   AESGCM      256`,
});

describe("tlsVerdict", () => {
  const good = [
    ...protocols,
    suite("xc02c", "ECDHE-ECDSA-AES256-GCM-SHA384"),
    suite("xcca9", "ECDHE-ECDSA-CHACHA20-POLY1305"),
    {
      id: "cert_keySize",
      severity: "OK",
      finding: "EC 256 bits (curve P-256)",
    },
    { id: "DH_groups", severity: "OK", finding: "ffdhe2048 ffdhe3072" },
    {
      id: "cert_revocation",
      severity: "HIGH",
      finding: "Neither CRL nor OCSP URI provided",
    },
    { id: "HSTS", severity: "LOW", finding: "not offered" },
  ];

  it("passes what the instance offers, its own authority's certificate included", () => {
    const verdict = tlsVerdict(good);
    assert.equal(verdict.pass, true);
    assert.equal(verdict.suites, 2);
  });

  it("fails a protocol below TLS 1.2", () => {
    const verdict = tlsVerdict([
      ...good.filter((finding) => finding.id !== "TLS1_1"),
      { id: "TLS1_1", severity: "LOW", finding: "offered (deprecated)" },
      {
        id: "cipher-tls1_1_xc013",
        severity: "LOW",
        finding: "TLSv1.1 xc013 ECDHE-RSA-AES128-SHA",
      },
    ]);
    assert.equal(verdict.pass, false);
    assert.equal(verdict.failures["protocols below TLS 1.2 offered"], 2);
  });

  it("fails a protocol it did not read", () => {
    const verdict = tlsVerdict(
      good.filter((finding) => finding.id !== "SSLv3"),
    );
    assert.equal(verdict.failures["protocols below TLS 1.2 not checked"], 1);
  });

  it("fails a suite without AEAD over TLS 1.2", () => {
    const verdict = tlsVerdict([
      ...good,
      suite("xc027", "ECDHE-RSA-AES128-SHA256"),
    ]);
    assert.equal(verdict.failures["suites over TLS 1.2 without AEAD"], 1);
  });

  it("fails a weak key and a small DH group", () => {
    const verdict = tlsVerdict([
      ...good,
      {
        id: "cert_keySize <hostCert#2>",
        severity: "MEDIUM",
        finding: "RSA 1024 bits",
      },
      { id: "DH_groups", severity: "OK", finding: "ffdhe1024" },
    ]);
    assert.equal(verdict.failures["weak keys"], 2);
    assert.equal(verdict.failures["findings of medium severity or above"], 1);
  });

  it("fails a finding of medium severity it does not accept", () => {
    const verdict = tlsVerdict([
      ...good,
      { id: "BREACH", severity: "MEDIUM", finding: "potentially vulnerable" },
    ]);
    assert.equal(verdict.pass, false);
  });
});

describe("parseRules", () => {
  it("reads ids and decisions, and skips notes", () => {
    const rules = parseRules("# a note\n10038\tIGNORE\t(why)\n\n40012\tFAIL\n");
    assert.equal(rules.get("10038"), "IGNORE");
    assert.equal(rules.get("40012"), "FAIL");
  });

  it("refuses a line it cannot read", () => {
    assert.throws(() => parseRules("10038 IGNORE"), /a rule that is not/);
    assert.throws(() => parseRules("10038\tMAYBE"), /a rule that is not/);
  });
});

describe("zapVerdict", () => {
  const report = (alerts) => ({ site: [{ alerts }] });

  it("passes low and informational alerts", () => {
    const verdict = zapVerdict(
      report([
        { pluginid: "10049", riskcode: "0" },
        { pluginid: "10015", riskcode: "1" },
      ]),
      new Map(),
    );
    assert.equal(verdict.pass, true);
    assert.deepEqual(verdict.counts, { FAIL: 0, WARN: 1, IGNORE: 1 });
  });

  it("warns a medium alert ZAP has little confidence in, and ignores a false positive", () => {
    const verdict = zapVerdict(
      report([
        { pluginid: "40035", riskcode: "2", confidence: "1" },
        { pluginid: "40018", riskcode: "3", confidence: "0" },
        { pluginid: "40018", riskcode: "3", confidence: "1" },
      ]),
      new Map(),
    );
    assert.deepEqual(verdict.counts, { FAIL: 1, WARN: 1, IGNORE: 1 });
  });

  it("fails high and medium alerts that no rule names", () => {
    const verdict = zapVerdict(
      report([
        { pluginid: "40018", riskcode: "3" },
        { pluginid: "10038", riskcode: "2" },
      ]),
      new Map(),
    );
    assert.equal(verdict.counts.FAIL, 2);
    assert.equal(verdict.pass, false);
  });

  it("reads an alert's own rule before its scanner's", () => {
    const verdict = zapVerdict(
      report([
        { pluginid: "10055", alertRef: "10055-6", riskcode: "2" },
        { pluginid: "10055", alertRef: "10055-4", riskcode: "2" },
      ]),
      new Map([["10055-6", "WARN"]]),
    );
    assert.deepEqual(verdict.counts, { FAIL: 1, WARN: 1, IGNORE: 0 });
  });

  it("says whether a line of the rules decided", () => {
    const rules = new Map([["10055-6", "WARN"]]);
    assert.deepEqual(
      zapDecision(
        { pluginid: "10055", alertRef: "10055-6", riskcode: "2" },
        rules,
      ),
      { decision: "WARN", ruled: true },
    );
    assert.deepEqual(
      zapDecision(
        { pluginid: "10015", alertRef: "10015", riskcode: "1" },
        rules,
      ),
      { decision: "WARN", ruled: false },
    );
  });

  it("decides by the rule first", () => {
    const verdict = zapVerdict(
      report([
        { pluginid: "10038", riskcode: "2" },
        { pluginid: "10015", riskcode: "1" },
      ]),
      new Map([
        ["10038", "IGNORE"],
        ["10015", "FAIL"],
      ]),
    );
    assert.deepEqual(verdict.counts, { FAIL: 1, WARN: 0, IGNORE: 1 });
  });
});

describe("fuzzVerdict", () => {
  const run = (failures, extra = {}) => ({
    operations: { total: 21, tested: 21, errored: 0 },
    test_cases: { generated: 500 },
    errors: [],
    failures,
    ...extra,
  });

  it("passes a run with nothing found", () => {
    const verdict = fuzzVerdict([run([]), run([])]);
    assert.equal(verdict.pass, true);
    assert.equal(verdict.totals.cases, 1000);
  });

  it("counts failures by their check", () => {
    const verdict = fuzzVerdict([
      run([{ code: "ST100", title: "Server error", count: 2 }]),
      run([{ code: "ST100", title: "Server error", count: 1 }]),
    ]);
    assert.equal(verdict.pass, false);
    assert.deepEqual(verdict.failures, { "ST100 Server error": 3 });
  });

  it("fails a run that tested nothing or stopped on an error", () => {
    assert.equal(
      fuzzVerdict([
        run([], { operations: { total: 21, tested: 0, errored: 0 } }),
      ]).pass,
      false,
    );
    assert.equal(fuzzVerdict([run([], { errors: [{}] })]).pass, false);
  });
});

describe("loadVerdict", () => {
  const thresholds = {
    maxErrorRate: 0.01,
    maxP95Ms: 500,
    maxMemoryMiB: 1024,
    minPace: 0.95,
  };
  const call = (ok, errors, p95) => ({ ok, errors, latency: { p95 } });
  const report = (overrides = {}) => ({
    apiRps: 20,
    load: {
      seconds: 10,
      health: call(100, 0, 5),
      write: call(100, 0, 120),
      read: call(100, 0, 80),
    },
    serverErrors: 0,
    memoryPeakBytes: 400 * 1024 * 1024,
    ...overrides,
  });

  it("passes a run under every threshold", () => {
    const verdict = loadVerdict(report(), thresholds);
    assert.equal(verdict.pass, true);
    assert.equal(verdict.measured.apiP95Ms, 120);
  });

  it("fails one server error", () => {
    assert.equal(
      loadVerdict(report({ serverErrors: 1 }), thresholds).pass,
      false,
    );
  });

  it("fails a slow p95, many errors, a memory peak and a pace not kept", () => {
    const slow = report();
    slow.load.read = call(100, 0, 900);
    assert.equal(loadVerdict(slow, thresholds).pass, false);
    const failing = report();
    failing.load.write = call(90, 10, 100);
    assert.equal(loadVerdict(failing, thresholds).pass, false);
    assert.equal(
      loadVerdict(report({ memoryPeakBytes: 2 * 1024 ** 3 }), thresholds).pass,
      false,
    );
    assert.equal(loadVerdict(report({ apiRps: 40 }), thresholds).pass, false);
    assert.equal(
      loadVerdict(report({ memoryPeakBytes: null }), thresholds).pass,
      false,
    );
    assert.equal(
      loadVerdict(report({ apiRps: undefined }), thresholds).pass,
      false,
    );
  });
});
