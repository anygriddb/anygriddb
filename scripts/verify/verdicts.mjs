#!/usr/bin/env node
/**
 * What decides the result of each live verification, read from what its
 * tool wrote, and what is printed of it: counts, never a finding's
 * detail. The logs and artifacts of this repository are public; a
 * scanner's findings go to code scanning, which maintainers alone read.
 *
 *   node scripts/verify/verdicts.mjs tls <testssl JSON>…
 *   node scripts/verify/verdicts.mjs zap <ZAP JSON report> <rules.tsv>
 *   node scripts/verify/verdicts.mjs fuzz <Schemathesis JSON report>…
 *   node scripts/verify/verdicts.mjs load <load report JSON> <thresholds JSON>
 *
 * Exits 1 when the verdict is a failure.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Severities testssl.sh gives, from the least. */
const SEVERITIES = [
  "DEBUG",
  "INFO",
  "OK",
  "LOW",
  "WARN",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
];

/**
 * Findings of medium severity or above that the instance's design
 * answers for, by testssl.sh's id.
 */
export const TLS_ACCEPTED = new Map([
  [
    "cert_revocation",
    "The instance's own authority (ADR 0029) publishes no revocation list: a certificate of the operator's carries its own.",
  ],
]);

const OLD_PROTOCOLS = ["SSLv2", "SSLv3", "TLS1", "TLS1_1"];

/** RSA under 2048 bits, an elliptic curve under 256, a DH group under 2048. */
function weakKey(finding) {
  const key = /^(RSA|EC|DSA|DH)\s+(\d+)\s*bits/i.exec(finding.finding);
  if (key) return Number(key[2]) < (key[1].toUpperCase() === "EC" ? 256 : 2048);
  if (finding.id === "DH_groups") {
    return [...finding.finding.matchAll(/ffdhe(\d+)/g)].some(
      ([, bits]) => Number(bits) < 2048,
    );
  }
  return false;
}

/** testssl.sh's findings, from one or several of its JSON files. */
export function tlsVerdict(findings) {
  const bySeverity = {};
  const failures = {
    "protocols below TLS 1.2 offered": 0,
    "protocols below TLS 1.2 not checked": 0,
    "suites over TLS 1.2 without AEAD": 0,
    "weak keys": 0,
    "findings of medium severity or above": 0,
  };
  let suites = 0;
  for (const finding of findings) {
    const severity = String(finding.severity ?? "INFO").toUpperCase();
    bySeverity[severity] = (bySeverity[severity] ?? 0) + 1;
    const id = String(finding.id ?? "");
    if (
      SEVERITIES.indexOf(severity) >= SEVERITIES.indexOf("MEDIUM") &&
      !TLS_ACCEPTED.has(id.split(" ")[0])
    ) {
      failures["findings of medium severity or above"] += 1;
    }
    if (OLD_PROTOCOLS.includes(id) && !/^not offered/.test(finding.finding)) {
      failures["protocols below TLS 1.2 offered"] += 1;
    }
    // A suite read under SSL, TLS 1.0 (`cipher-tls1_x…`) or TLS 1.1.
    if (/^cipher-(ssl|tls1_x|tls1_1_)/.test(id)) {
      failures["protocols below TLS 1.2 offered"] += 1;
    }
    if (id.startsWith("cipher-tls1_2_")) {
      suites += 1;
      const name = String(finding.finding).split(/\s+/)[2] ?? "";
      if (!/GCM|CHACHA20|CCM/i.test(name)) {
        failures["suites over TLS 1.2 without AEAD"] += 1;
      }
    }
    if (
      (id.startsWith("cert_keySize") || id === "DH_groups") &&
      weakKey(finding)
    ) {
      failures["weak keys"] += 1;
    }
  }
  const seen = new Set(findings.map((finding) => finding.id));
  failures["protocols below TLS 1.2 not checked"] = OLD_PROTOCOLS.filter(
    (id) => !seen.has(id),
  ).length;
  if (suites === 0) failures["suites over TLS 1.2 without AEAD"] += 1;
  const pass = Object.values(failures).every((count) => count === 0);
  return { pass, bySeverity, suites, failures };
}

/**
 * A rules file: `<alert id>\t<FAIL|WARN|IGNORE>\t(<why>)`, `#` for a note.
 * An id is a rule's (`10055`) or one of its alerts' (`10055-6`): the
 * alert's own is read first.
 */
export function parseRules(text) {
  const rules = new Map();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [id, action] = line.split("\t");
    if (
      !/^\d+(-\d+)?$/.test(id) ||
      !["FAIL", "WARN", "IGNORE"].includes(action)
    ) {
      throw new Error(
        `a rule that is not "<id>\\t<FAIL|WARN|IGNORE>": ${line}`,
      );
    }
    rules.set(id, action);
  }
  return rules;
}

/**
 * What an alert no rule names decides, by ZAP's risk (0 to 3) and its
 * confidence in it (0, a false positive, to 3): high risk fails; medium
 * fails, unless ZAP says its confidence is low, as when a check could
 * read a status and nothing else (the app answers every path it does not
 * know with its page); low warns; informational is ignored.
 */
export function byRisk(risk, confidence) {
  if (confidence === 0) return "IGNORE";
  if (risk >= 3) return "FAIL";
  if (risk === 2) return confidence === 1 ? "WARN" : "FAIL";
  return risk === 1 ? "WARN" : "IGNORE";
}

/**
 * What decides one alert of ZAP's JSON report: a line of the rules, with
 * its reason (`ruled`), or else its risk.
 */
export function zapDecision(alert, rules) {
  const ruled =
    rules.get(String(alert.alertRef)) ?? rules.get(String(alert.pluginid));
  return ruled
    ? { decision: ruled, ruled: true }
    : {
        decision: byRisk(Number(alert.riskcode), Number(alert.confidence ?? 3)),
        ruled: false,
      };
}

/** ZAP's JSON report against the rules: alerts counted by decision. */
export function zapVerdict(report, rules) {
  const counts = { FAIL: 0, WARN: 0, IGNORE: 0 };
  for (const site of report.site ?? []) {
    for (const alert of site.alerts ?? []) {
      counts[zapDecision(alert, rules).decision] += 1;
    }
  }
  return { pass: counts.FAIL === 0, counts };
}

/**
 * Schemathesis's JSON run reports: operations tested, cases generated,
 * and failures counted by the check that found them.
 */
export function fuzzVerdict(reports) {
  const totals = { operations: 0, tested: 0, errored: 0, cases: 0, errors: 0 };
  const failures = {};
  for (const report of reports) {
    totals.operations += report.operations?.total ?? 0;
    totals.tested += report.operations?.tested ?? 0;
    totals.errored += report.operations?.errored ?? 0;
    totals.cases += report.test_cases?.generated ?? 0;
    totals.errors += report.errors?.length ?? 0;
    for (const failure of report.failures ?? []) {
      const name = `${String(failure.code)} ${String(failure.title)}`;
      failures[name] = (failures[name] ?? 0) + Number(failure.count ?? 1);
    }
  }
  return {
    pass:
      totals.tested > 0 &&
      totals.errored === 0 &&
      totals.errors === 0 &&
      Object.keys(failures).length === 0,
    totals,
    failures,
  };
}

/**
 * A load run against its thresholds: the server errors the instance
 * counted, the clients' error rate, the p95 of the API's reads and
 * writes, the share of the pace asked of the API that it kept, and the
 * application's memory at its peak.
 */
export function loadVerdict(report, thresholds) {
  const { load } = report;
  const calls = ["health", "write", "read"].map((kind) => load[kind]);
  const ok = calls.reduce((sum, call) => sum + call.ok, 0);
  const errors = calls.reduce((sum, call) => sum + call.errors, 0);
  const errorRate = ok + errors === 0 ? 1 : errors / (ok + errors);
  const p95 = Math.max(
    load.write.latency.p95 ?? Infinity,
    load.read.latency.p95 ?? Infinity,
  );
  const api = [load.write, load.read].reduce(
    (sum, call) => sum + call.ok + call.errors,
    0,
  );
  const measured = {
    requests: ok + errors,
    apiPerSecond: load.seconds ? Math.round(api / load.seconds) : null,
    serverErrors: report.serverErrors ?? 0,
    errorRate,
    apiP95Ms: Math.round(p95),
    writeP50Ms: Math.round(load.write.latency.p50 ?? 0),
    readP50Ms: Math.round(load.read.latency.p50 ?? 0),
    memoryPeakMiB:
      report.memoryPeakBytes == null
        ? null
        : Math.round(report.memoryPeakBytes / 1024 / 1024),
  };
  const checks = {
    "no server error": measured.serverErrors === 0,
    [`error rate under ${String(thresholds.maxErrorRate * 100)}%`]:
      errorRate < thresholds.maxErrorRate,
    [`API p95 under ${String(thresholds.maxP95Ms)} ms`]:
      p95 < thresholds.maxP95Ms,
    [`memory peak under ${String(thresholds.maxMemoryMiB)} MiB`]:
      measured.memoryPeakMiB !== null &&
      measured.memoryPeakMiB < thresholds.maxMemoryMiB,
    [`at least ${String(thresholds.minPace * 100)}% of the pace kept`]:
      measured.apiPerSecond !== null &&
      measured.apiPerSecond >= thresholds.minPace * (report.apiRps ?? Infinity),
  };
  return { pass: Object.values(checks).every(Boolean), measured, checks };
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function print(title, entries) {
  console.log(title);
  for (const [name, value] of Object.entries(entries)) {
    console.log(
      `  ${name}: ${typeof value === "boolean" ? (value ? "passed" : "FAILED") : String(value)}`,
    );
  }
}

function main([kind, ...files]) {
  let verdict;
  if (kind === "tls") {
    verdict = tlsVerdict(files.flatMap(readJson));
    print("Findings by severity (testssl.sh):", verdict.bySeverity);
    print(
      `TLS 1.2 suites read: ${String(verdict.suites)}. Against the policy:`,
      verdict.failures,
    );
  } else if (kind === "zap") {
    verdict = zapVerdict(
      readJson(files[0]),
      parseRules(readFileSync(files[1], "utf8")),
    );
    print(
      "Alerts by decision (the rules file, then the risk):",
      verdict.counts,
    );
  } else if (kind === "fuzz") {
    verdict = fuzzVerdict(files.map(readJson));
    print("Operations and cases (Schemathesis):", verdict.totals);
    print("Failures by check:", verdict.failures);
  } else if (kind === "load") {
    verdict = loadVerdict(readJson(files[0]), readJson(files[1]));
    print("Measured:", verdict.measured);
    print("Thresholds:", verdict.checks);
  } else {
    throw new Error("usage: verdicts.mjs tls|zap|fuzz|load <files>");
  }
  console.log(verdict.pass ? "Passed." : "Failed.");
  if (!verdict.pass) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}
