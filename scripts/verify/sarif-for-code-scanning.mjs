#!/usr/bin/env node
/**
 * The SARIF report code scanning keeps of a ZAP run, made from ZAP's JSON
 * report and the rules that decide it (scripts/verify/zap-rules.tsv): what
 * fails, and what warns with no line of the rules to say why. What a line
 * accepts, with its reason, and what is ignored stay out: an alert of code
 * scanning is fixed, never dismissed, and the report itself keeps them.
 *
 * ZAP names the address it scanned (`https://…`), and code scanning
 * refuses a location whose scheme is not the checkout's: each becomes a
 * path under `scanned/`, the address kept in its description.
 *
 *   node scripts/verify/sarif-for-code-scanning.mjs <ZAP JSON report> <rules.tsv> <out.sarif>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseRules, zapDecision } from "./verdicts.mjs";

/** Of an alert's instances, those kept as its locations: enough to find it. */
const LOCATIONS = 10;

const LEVELS = { FAIL: "error", WARN: "warning" };

/**
 * An absolute http(s) address as a path under `scanned/`: its host (with
 * its port), then its path, the site's root as `index`. Its query and
 * fragment stay in the location's description. Anything else is null.
 */
export function scannedPath(uri) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const path = parsed.pathname.replace(/^\/+/, "");
  return `scanned/${parsed.host}/${path === "" ? "index" : path}`;
}

function location(uri, method) {
  const path = scannedPath(uri);
  if (path === null) return null;
  return {
    physicalLocation: {
      artifactLocation: {
        uri: path,
        description: { text: method ? `${method} ${uri}` : uri },
      },
    },
  };
}

/** The SARIF code scanning keeps of a ZAP JSON report, by the rules. */
export function sarifOf(report, rules) {
  const kinds = new Map();
  const results = [];
  for (const site of report.site ?? []) {
    for (const alert of site.alerts ?? []) {
      const { decision, ruled } = zapDecision(alert, rules);
      if (decision === "IGNORE" || (decision === "WARN" && ruled)) continue;
      const id = String(alert.alertRef ?? alert.pluginid);
      const name = String(alert.name ?? alert.alert ?? id);
      kinds.set(id, { id, shortDescription: { text: name } });
      const found = (alert.instances ?? [])
        .map((instance) => location(instance.uri, instance.method))
        .filter((place) => place !== null)
        .slice(0, LOCATIONS);
      // An alert of the site as a whole is placed at its root.
      const root = location(site["@name"]);
      results.push({
        ruleId: id,
        level: LEVELS[decision],
        message: { text: name },
        locations: found.length > 0 ? found : root ? [root] : [],
      });
    }
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "ZAP",
            informationUri: "https://www.zaproxy.org/",
            rules: [...kinds.values()],
          },
        },
        results,
      },
    ],
  };
}

function main([report, rules, output]) {
  if (!report || !rules || !output) {
    throw new Error(
      "usage: sarif-for-code-scanning.mjs <ZAP JSON report> <rules.tsv> <out.sarif>",
    );
  }
  const sarif = sarifOf(
    JSON.parse(readFileSync(report, "utf8")),
    parseRules(readFileSync(rules, "utf8")),
  );
  writeFileSync(output, `${JSON.stringify(sarif, null, 2)}\n`);
  console.log(
    `Code scanning gets ${String(sarif.runs[0].results.length)} alert(s).`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}
