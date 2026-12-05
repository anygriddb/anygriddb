#!/usr/bin/env node
/**
 * Rewrites a ZAP SARIF report so GitHub Code Scanning will accept it.
 *
 * ZAP points each finding at the URL it scanned (`https://…`). Code
 * Scanning expects location URIs that match the checkout (`file://` or a
 * path relative to the repository), and rejects the upload with
 * `SARIF URI scheme "https" did not match the checkout URI scheme "file"`.
 *
 * Each absolute http(s) location URI becomes a repo-relative path under
 * `scanned/`; the original URL is kept in the artifact's description.
 * Rule help URIs and other absolute links are left alone.
 *
 *   node scripts/verify/sarif-for-code-scanning.mjs <in.sarif> <out.sarif>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * An absolute http(s) URL as a path under `scanned/`: host (with port),
 * then the path with no leading slash. The site root becomes `index`.
 * Query and fragment are dropped; they stay on the description note.
 * Anything else returns null and is left unchanged.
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

/** Rewrites http(s) physical locations in place; returns how many it changed. */
export function normalizeSarifForCodeScanning(sarif) {
  let rewritten = 0;

  function fix(location) {
    const artifact = location?.physicalLocation?.artifactLocation;
    if (!artifact || typeof artifact.uri !== "string") return;
    const relative = scannedPath(artifact.uri);
    if (relative === null) return;
    const note = `Scanned URL: ${artifact.uri}`;
    const existing =
      typeof artifact.description?.text === "string"
        ? artifact.description.text.trim()
        : "";
    artifact.description = {
      text: existing ? `${existing} — ${note}` : note,
    };
    artifact.uri = relative;
    delete artifact.uriBaseId;
    rewritten += 1;
  }

  for (const run of sarif.runs ?? []) {
    for (const result of run.results ?? []) {
      for (const location of result.locations ?? []) fix(location);
      for (const location of result.relatedLocations ?? []) fix(location);
    }
  }
  return rewritten;
}

function main([input, output]) {
  if (!input || !output) {
    throw new Error(
      "usage: sarif-for-code-scanning.mjs <in.sarif> <out.sarif>",
    );
  }
  const sarif = JSON.parse(readFileSync(input, "utf8"));
  const rewritten = normalizeSarifForCodeScanning(sarif);
  writeFileSync(output, `${JSON.stringify(sarif, null, 2)}\n`);
  console.log(
    `Rewrote ${String(rewritten)} location URI(s) for code scanning.`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}
