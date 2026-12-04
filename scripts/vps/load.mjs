#!/usr/bin/env node
/**
 * Bootstrap an AnyGridDB VPS harness instance (signup → TOTP → base →
 * table → API token) then drive concurrent /health and /api/v1 row R/W.
 *
 * Usage:
 *   node scripts/vps/load.mjs [--base https://localhost:3100] [--seconds 30]
 *     [--concurrency 8] [--out path.json] [--bootstrap-only]
 *
 * An instance takes one sign-up as its first, so its account is made once:
 * --bootstrap-only makes it and prints its token and table, which the runs
 * that follow take from VPS_API_TOKEN and VPS_TABLE_ID (run.sh does both).
 * A run given neither makes its own. Nothing is read from a file: what is
 * on the disk never goes to the instance.
 *
 * TLS is verified: run it with NODE_EXTRA_CA_CERTS pointing at the
 * instance's authority (run.sh copies it to data/vps/authority.crt).
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { signUpFirst } from "../verify/client.mjs";

function parseArgs(argv) {
  const out = {
    base: process.env.VPS_BASE_URL ?? "https://localhost:3100",
    seconds: 30,
    concurrency: 4,
    /** Cap /api/v1 calls (default under the 600/min rate limit). */
    apiRps: 8,
    out: null,
    bootstrapOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base") out.base = argv[++i];
    else if (arg === "--seconds") out.seconds = Number(argv[++i]);
    else if (arg === "--concurrency") out.concurrency = Number(argv[++i]);
    else if (arg === "--api-rps") out.apiRps = Number(argv[++i]);
    else if (arg === "--out") out.out = argv[++i];
    else if (arg === "--bootstrap-only") out.bootstrapOnly = true;
    else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: load.mjs [--base URL] [--seconds N] [--concurrency N] [--api-rps N] [--out file] [--bootstrap-only]",
      );
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return out;
}

function makePacer(rps) {
  let nextSlot = 0;
  return async function pace() {
    if (!(rps > 0)) return;
    const now = Date.now();
    const slot = Math.max(now, nextSlot);
    nextSlot = slot + 1000 / rps;
    const wait = slot - now;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };
}

export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

export function summarizeLatencies(samplesMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0] ?? null,
    max: sorted[sorted.length - 1] ?? null,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
  };
}

async function bootstrap(base) {
  const stamp = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
  // The harness's account is its instance's first: it takes the token
  // run.sh asked the instance for (`anygriddb install-token`).
  const { session } = await signUpFirst(base, {
    email: `vps-${stamp}@example.com`,
    password: randomBytes(18).toString("base64url"),
    installToken: process.env.VPS_INSTALL_TOKEN,
  });
  const madeBase = await session.call("catalog.createBase", {
    name: "VPS Bench",
  });
  const table = await session.call("catalog.createTable", {
    baseId: madeBase.id,
    name: "Items",
    columns: [{ name: "title", label: "Title", fieldType: "text" }],
  });
  const tokenRow = await session.call("auth.createToken", {
    name: "vps-load",
    baseIds: [madeBase.id],
  });
  return { tableId: table.id, token: tokenRow.token };
}

/** The account `env` names, made by an earlier run, or one made here. */
export async function accountFor(base, env, make = bootstrap) {
  const { VPS_API_TOKEN: token, VPS_TABLE_ID: tableId } = env;
  return token && tableId ? { token, tableId } : make(base);
}

async function timed(fn) {
  const start = performance.now();
  try {
    const result = await fn();
    return { ok: true, ms: performance.now() - start, result };
  } catch (error) {
    return {
      ok: false,
      ms: performance.now() - start,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function apiFetch(base, token, path, { method = "GET", body } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(new URL(path, base), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `${method} ${path} → ${response.status} ${text.slice(0, 200)}`,
    );
  }
  return text ? JSON.parse(text) : null;
}

async function runLoad(opts, ctx) {
  const deadline = Date.now() + opts.seconds * 1000;
  const healthMs = [];
  const readMs = [];
  const writeMs = [];
  let healthErrors = 0;
  let readErrors = 0;
  let writeErrors = 0;
  let writes = 0;
  let reads = 0;
  let healthOk = 0;
  const paceApi = makePacer(opts.apiRps);

  async function worker(id) {
    while (Date.now() < deadline) {
      const health = await timed(async () => {
        const reply = await fetch(new URL("/health", opts.base));
        if (!reply.ok) throw new Error(`health ${reply.status}`);
        return reply.json();
      });
      healthMs.push(health.ms);
      if (health.ok) healthOk++;
      else healthErrors++;

      await paceApi();
      const write = await timed(() =>
        apiFetch(
          opts.base,
          ctx.token,
          `/api/v1/tables/${ctx.tableId}/records`,
          {
            method: "POST",
            body: {
              records: [{ fields: { title: `row-${id}-${writes}` } }],
            },
          },
        ),
      );
      writeMs.push(write.ms);
      if (write.ok) writes++;
      else writeErrors++;

      await paceApi();
      const read = await timed(() =>
        apiFetch(
          opts.base,
          ctx.token,
          `/api/v1/tables/${ctx.tableId}/records?limit=50`,
        ),
      );
      readMs.push(read.ms);
      if (read.ok) reads++;
      else readErrors++;
    }
  }

  await Promise.all(
    Array.from({ length: opts.concurrency }, (_, i) => worker(i)),
  );

  return {
    seconds: opts.seconds,
    concurrency: opts.concurrency,
    health: {
      ok: healthOk,
      errors: healthErrors,
      latency: summarizeLatencies(healthMs),
    },
    write: {
      ok: writes,
      errors: writeErrors,
      latency: summarizeLatencies(writeMs),
    },
    read: {
      ok: reads,
      errors: readErrors,
      latency: summarizeLatencies(readMs),
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const started = new Date().toISOString();
  if (opts.bootstrapOnly) {
    console.error(`bootstrap against ${opts.base}`);
    const { token, tableId } = await bootstrap(opts.base);
    process.stdout.write(`${token} ${tableId}\n`);
    return;
  }
  const account = await accountFor(opts.base, process.env);
  console.error(`load ${opts.seconds}s concurrency=${opts.concurrency}`);
  const load = await runLoad(opts, account);

  // Measured here only: what the server sent (ids, bodies) stays out of
  // the file.
  const report = {
    started,
    finished: new Date().toISOString(),
    baseUrl: opts.base,
    load,
  };

  const json = JSON.stringify(report, null, 2);
  if (opts.out) writeFileSync(opts.out, `${json}\n`);
  else console.log(json);
}

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
