/**
 * Metrics and traces (ADR 0018, ADR 0092). `/metrics` is Prometheus text,
 * served when a token is set in the environment or saved by an
 * administrator. The environment wins. Traces are OpenTelemetry spans,
 * made when an endpoint is named: without one, the tracer does nothing
 * and its SDK is never loaded. Nothing leaves the instance by default.
 */
import type { LookupFunction } from "node:net";
import { timingSafeEqual } from "node:crypto";
import type pg from "pg";
import {
  context,
  type Span,
  SpanStatusCode,
  trace,
  type Tracer,
} from "@opentelemetry/api";
import { AppError } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { BUILD } from "./build-info.js";
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  type GaugeConfiguration,
  Histogram,
  Registry,
} from "@prometheus-io/client";
import { recordSourceLoad } from "./source-load.js";

export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: "anygriddb_" });

/** A gauge its `collect` fills at each scrape: only the registry holds it. */
function registerScrapedGauge<T extends string>(
  configuration: Omit<GaugeConfiguration<T>, "registers">,
): void {
  registry.registerMetric(new Gauge({ ...configuration, registers: [] }));
}

/** Always 1: the running version and commit ride on its labels (ADR 0048). */
new Gauge({
  name: "anygriddb_build_info",
  help: "The AnyGridDB version and commit running.",
  labelNames: ["version", "commit"] as const,
  registers: [registry],
}).set({ version: BUILD.version, commit: BUILD.commit ?? "" }, 1);

const SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

const httpRequests = new Counter({
  name: "anygriddb_http_requests_total",
  help: "HTTP requests answered, by route pattern and status class.",
  labelNames: ["method", "route", "status"] as const,
  registers: [registry],
});
const httpDuration = new Histogram({
  name: "anygriddb_http_request_duration_seconds",
  help: "Time to answer an HTTP request, by route pattern.",
  labelNames: ["method", "route"] as const,
  buckets: SECONDS,
  registers: [registry],
});
const procedureDuration = new Histogram({
  name: "anygriddb_trpc_procedure_duration_seconds",
  help: "Time to run a tRPC procedure, by procedure and outcome.",
  labelNames: ["procedure", "outcome"] as const,
  buckets: SECONDS,
  registers: [registry],
});
const sourceDuration = new Histogram({
  name: "anygriddb_source_operation_duration_seconds",
  help: "Time of one read or write transaction in a client's database.",
  labelNames: ["source", "engine", "kind", "outcome"] as const,
  buckets: SECONDS,
  registers: [registry],
});
const sourceInFlight = new Gauge({
  name: "anygriddb_source_operations_in_flight",
  help: "Transactions under way in each client's database: connections in use.",
  labelNames: ["source", "engine"] as const,
  registers: [registry],
});
const jobDuration = new Histogram({
  name: "anygriddb_job_duration_seconds",
  help: "Time to run one background task, by task and outcome.",
  labelNames: ["task", "outcome"] as const,
  buckets: [...SECONDS, 60, 300],
  registers: [registry],
});

const clientErrors = new Counter({
  name: "anygriddb_client_errors_total",
  help: "Failures pages reported from browsers: a page that could not be drawn, an uncaught error, a refused promise.",
  labelNames: ["kind"] as const,
  registers: [registry],
});

/** One failure a page reported (`client-errors.ts`). */
export function clientErrorReported(kind: string): void {
  clientErrors.inc({ kind });
}

const databaseUnreachable = new Counter({
  name: "anygriddb_database_unreachable_total",
  help: "Queries that got no connection to AnyGridDB's database, which did not answer, refused the sign-in, or had none left, and connections it ended under a statement (it stopped, restarted or crashed).",
  registers: [registry],
});

/** One query that got no connection, or one connection ended under a statement (`DatabaseUnreachable`). */
export function databaseUnreachableCounted(): void {
  databaseUnreachable.inc();
}

const databaseFull = new Counter({
  name: "anygriddb_database_full_total",
  help: "Statements AnyGridDB's database refused for want of room on its disk (SQLSTATE 53100): each answered database_full. Its volume's free space is watched from the host.",
  registers: [registry],
});

/** One statement the database had no room on its disk for. */
export function databaseFullCounted(): void {
  databaseFull.inc();
}

const storageUnavailable = new Counter({
  name: "anygriddb_storage_unavailable_total",
  help: "Calls to the object store it could not serve: it did not answer, kept the call waiting past its deadline, or failed itself. Each answered storage_unavailable.",
  registers: [registry],
});

/** One call the object store could not serve (`storeUnavailable`). */
export function storageUnavailableCounted(): void {
  storageUnavailable.inc();
}

const actingAs = new Counter({
  name: "anygriddb_acting_as_total",
  help: "An administrator started or stopped acting as someone, or was refused.",
  labelNames: ["result"] as const,
  registers: [registry],
});

/** `started`, `ended`, or `refused`. No account id: the label stays small. */
export function actingAsCounted(result: "started" | "ended" | "refused"): void {
  actingAs.inc({ result });
}

const undeclaredPermissions = new Counter({
  name: "anygriddb_undeclared_permission_total",
  help: "Checks that asked a permission their way in did not declare: a declaration to complete. The check itself decided.",
  registers: [registry],
});

/** A check asked what its way in does not declare (`access/declaration.ts`). */
export function undeclaredPermissionCounted(): void {
  undeclaredPermissions.inc();
}

const automationScripts = new Counter({
  name: "anygriddb_automation_scripts_total",
  help: "Scripts automations ran, by how each ended: success, error, timeout, memory, stopped.",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

/** One script of an automation, ended (ADR 0099). */
export function automationScriptCounted(
  outcome: "success" | "error" | "timeout" | "memory" | "stopped",
): void {
  automationScripts.inc({ outcome });
}

const webhookFiltersRefused = new Counter({
  name: "anygriddb_webhook_filters_refused_total",
  help: "Events a webhook sent nothing for: its stored filter does not read as written.",
  registers: [registry],
});

/** One event a webhook let pass, its filter unreadable or out of date. */
export function webhookFilterRefusedCounted(): void {
  webhookFiltersRefused.inc();
}

const automationFieldsGone = new Counter({
  name: "anygriddb_automation_fields_gone_total",
  help: "Times an automation did not run: a field it names is in the trash or was deleted, or its script may name one deleted.",
  registers: [registry],
});

/** One time an automation was held by a field it names that went. */
export function automationFieldsGoneCounted(): void {
  automationFieldsGone.inc();
}

const automationRunsPaced = new Counter({
  name: "anygriddb_automation_runs_paced_total",
  help: "Runs past their automation's limit: delayed to a later minute, or dropped after a day of waiting.",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

/** One run that could not start when it was asked (ADR 0115). */
export function automationRunPaced(outcome: "delayed" | "dropped"): void {
  automationRunsPaced.inc({ outcome });
}

const queueJobsReleasedTotal = new Counter({
  name: "anygriddb_queue_jobs_released_total",
  help: "Jobs held by a worker whose process stopped, released: run again, or failed when they had no attempt left (ADR 0170).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

/** What one sweep released of the jobs stopped processes held. */
export function queueJobsReleased(released: {
  retried: number;
  failed: number;
}): void {
  if (released.retried > 0) {
    queueJobsReleasedTotal.inc({ outcome: "retried" }, released.retried);
  }
  if (released.failed > 0) {
    queueJobsReleasedTotal.inc({ outcome: "failed" }, released.failed);
  }
}

/** How long a scrape waits for AnyGridDB's own database. */
const SCRAPE_READ_MS = 2_000;

/** How long an answer that came after its scrape is still worth giving. */
const LATE_ANSWER_MS = 120_000;

/**
 * Reads made for scrapes, one at a time. A database that does not answer
 * must not take the scrape with it, and a slow one must not be asked again
 * while it still works on the last question. A scrape waits for the running
 * read within a limit; an answer that comes after it goes to the scrapes
 * that follow, so a read slower than the limit still gives a value.
 * Undefined when the read failed or nothing has answered lately.
 */
export function scrapeReader<T>(withinMs: number = SCRAPE_READ_MS) {
  let running: Promise<{ value: T } | undefined> | undefined;
  let late: { value: T; at: number } | undefined;
  return async (read: () => Promise<T>): Promise<T | undefined> => {
    running ??= Promise.resolve()
      .then(read)
      .then(
        (value) => ({ value }),
        () => undefined,
      )
      .finally(() => {
        running = undefined;
      });
    const current = running;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gaveUp = new Promise<"gave up">((resolve) => {
      timer = setTimeout(() => {
        resolve("gave up");
      }, withinMs);
    });
    const answer = await Promise.race([current, gaveUp]);
    clearTimeout(timer);
    if (answer !== "gave up") {
      late = undefined;
      return answer?.value;
    }
    void current.then((settled) => {
      late = settled && { value: settled.value, at: Date.now() };
    });
    return late && Date.now() - late.at < LATE_ANSWER_MS
      ? late.value
      : undefined;
  };
}

/** Whether AnyGridDB's own database answers the scrapes' reads. */
export function registerDatabaseReachableGauge(db: Database): void {
  const readAnswer = scrapeReader<true>();
  let reachable = true;
  registerScrapedGauge({
    name: "anygriddb_database_reachable",
    help: "1 while AnyGridDB's own database answers the scrapes' reads, even slowly, 0 when it does not.",
    async collect() {
      const answer = await readAnswer(async () => {
        await sql`select 1`.execute(db);
        return true;
      });
      const now = answer === true;
      if (reachable && !now) console.error("the database answers no scrape");
      reachable = now;
      this.set(now ? 1 : 0);
    },
  });
}

/**
 * Jobs waiting, scheduled, running, and failed for good, read at scrape.
 * While the database does not answer there is no count to give: no series.
 */
export function registerQueueGauge(db: Database): void {
  const readJobs = scrapeReader<{ state: string; count: string }[]>();
  registerScrapedGauge({
    name: "anygriddb_queue_jobs",
    help: "Background jobs by state: ready, scheduled, running, failed.",
    labelNames: ["state"] as const,
    async collect() {
      const rows = await readJobs(async () => {
        const result = await sql<{ state: string; count: string }>`
          select case
              when locked_at is not null then 'running'
              when attempts >= max_attempts then 'failed'
              when run_at <= now() then 'ready'
              else 'scheduled'
            end as state, count(*)::text as count
          from graphile_worker.jobs
          group by 1
        `.execute(db);
        return result.rows;
      });
      this.reset();
      if (!rows) return;
      for (const state of ["ready", "scheduled", "running", "failed"]) {
        const found = rows.find((row) => row.state === state);
        this.set({ state }, Number(found?.count ?? 0));
      }
    },
  });
}

/** What a `pg` pool says of its connections. */
type PoolCounts = {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  options: { max?: number };
};

/** How often the pool is asked how many requests wait for a connection. */
const POOL_SAMPLE_MS = 1_000;

/**
 * The pool every request goes through. Open and idle connections are read
 * at scrape. Requests waiting for a connection are sampled every second,
 * and a scrape gives the most seen since the one before: a wait is over in
 * seconds and would fall between two scrapes, and read at the scrape it
 * would count the scrape's own queries. A number that stays above zero
 * says the pool is too small for the load, or that reads hold their
 * connection too long. Returns what stops the sampling.
 */
export function registerPoolGauge(
  pool: PoolCounts,
  everyMs: number = POOL_SAMPLE_MS,
): () => void {
  let waited = 0;
  const sampler = setInterval(() => {
    waited = Math.max(waited, pool.waitingCount);
  }, everyMs);
  sampler.unref();
  registerScrapedGauge({
    name: "anygriddb_db_pool_connections",
    help: "AnyGridDB's own database pool: connections open, connections idle, the most requests seen waiting for one since the last scrape, and the most it opens.",
    labelNames: ["state"] as const,
    collect() {
      this.set({ state: "open" }, pool.totalCount);
      this.set({ state: "idle" }, pool.idleCount);
      this.set({ state: "waiting" }, waited);
      this.set({ state: "max" }, pool.options.max ?? 0);
      waited = 0;
    },
  });
  return () => {
    clearInterval(sampler);
  };
}

const queryDuration = new Histogram({
  name: "anygriddb_db_query_duration_seconds",
  help: "Time of one query on AnyGridDB's own database. The statement is not a label.",
  buckets: SECONDS,
  registers: [registry],
});

/** Records one query against the product database. The text is not kept. */
function observeDbQuery(seconds: number): void {
  queryDuration.observe(seconds);
}

function isPromise(value: unknown): value is Promise<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof value.then === "function"
  );
}

/** Times every query the pool runs. A callback form is left to the driver. */
export function watchQueries(pool: pg.Pool): void {
  const original = pool.query.bind(pool);
  const timed = (...args: unknown[]): unknown => {
    const started = performance.now();
    const result = (original as (...inner: unknown[]) => unknown)(...args);
    if (!isPromise(result)) return result;
    return result.then(
      (value: unknown) => {
        observeDbQuery((performance.now() - started) / 1000);
        return value;
      },
      (error: unknown) => {
        observeDbQuery((performance.now() - started) / 1000);
        throw error;
      },
    );
  };
  pool.query = timed as pg.Pool["query"];
}

/**
 * The size of AnyGridDB's own database, read when Prometheus scrapes. While
 * the database does not answer, the series keeps its last reading.
 */
export function registerDatabaseSizeGauge(db: Database): void {
  const readSize = scrapeReader<string | undefined>();
  registerScrapedGauge({
    name: "anygriddb_database_size_bytes",
    help: "Size of AnyGridDB's own database, in bytes.",
    async collect() {
      const bytes = await readSize(async () => {
        const result = await sql<{ bytes: string }>`
          select pg_database_size(current_database())::text as bytes
        `.execute(db);
        return result.rows[0]?.bytes;
      });
      if (bytes !== undefined) this.set(Number(bytes));
    },
  });
}

const websocketsRefused = new Counter({
  name: "anygriddb_websocket_refused_total",
  help: "Browser sockets closed or refused for what they cost: a client that reads too slowly, sends too fast, or an account with too many open.",
  labelNames: ["reason"] as const,
  registers: [registry],
});

/** One socket closed or refused. No account id: the label stays small. */
export function websocketRefused(
  reason: "slow_reader" | "too_many_messages" | "too_many_sockets",
): void {
  websocketsRefused.inc({ reason });
}

/** Open browser sockets on this process. */
export function registerWebsocketGauge(count: () => number): void {
  registerScrapedGauge({
    name: "anygriddb_websocket_connections",
    help: "Browser sockets open on this process.",
    collect() {
      this.set(count());
    },
  });
}

/* ------------------------------------------------------------------ */
/* Traces                                                              */
/* ------------------------------------------------------------------ */

let tracer: Tracer = trace.getTracer("anygriddb");

/**
 * Starts sending spans to the operator's OTLP endpoint, or does nothing.
 * The SDK loads only then. Returns what flushes and stops it.
 */
/** `k=v,k2=v2` as the OpenTelemetry env convention spells headers. */
function otlpHeaders(
  raw: string | undefined,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  const headers: Record<string, string> = {};
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    headers[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export async function startTracing(settings: {
  endpoint?: string | undefined;
  headers?: string | undefined;
  /** How a collector saved in Administration finds its address. */
  lookup?: LookupFunction | undefined;
  serviceName: string;
  version: string;
}): Promise<() => Promise<void>> {
  if (!settings.endpoint) return () => Promise.resolve();
  const [{ TracerProvider, BatchSpanProcessor }, contexts, otlp, resources] =
    await Promise.all([
      import("@opentelemetry/sdk-trace"),
      import("@opentelemetry/context-async-hooks"),
      import("@opentelemetry/exporter-trace-otlp-http"),
      import("@opentelemetry/resources"),
    ]);
  const headers = otlpHeaders(settings.headers);
  const provider = new TracerProvider({
    resource: resources.resourceFromAttributes({
      "service.name": settings.serviceName,
      "service.version": settings.version,
    }),
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: new otlp.OTLPTraceExporter({
          url: `${settings.endpoint.replace(/\/$/, "")}/v1/traces`,
          ...(headers ? { headers } : {}),
          ...(settings.lookup
            ? {
                httpAgentOptions: {
                  keepAlive: true,
                  lookup: settings.lookup,
                },
              }
            : {}),
        }),
      }),
    ],
  });
  // A span's children are found through the async context Node keeps:
  // without this manager, every span would start a trace of its own.
  const manager = new contexts.AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  trace.setGlobalTracerProvider(provider);
  tracer = trace.getTracer("anygriddb", settings.version);
  return async () => {
    await provider.shutdown();
    trace.disable();
    context.disable();
    tracer = trace.getTracer("anygriddb");
  };
}

/** Runs `body` in a span of its own, child of the active one. */
async function traced<T>(
  name: string,
  attributes: Record<string, string>,
  body: () => Promise<T>,
  parent?: Span,
): Promise<T> {
  const active = parent ? trace.setSpan(context.active(), parent) : undefined;
  const run = (span: Span) =>
    body().then(
      (value) => {
        span.end();
        return value;
      },
      (error: unknown) => {
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.end();
        throw error;
      },
    );
  return active
    ? tracer.startActiveSpan(name, { attributes }, active, run)
    : tracer.startActiveSpan(name, { attributes }, run);
}

/* ------------------------------------------------------------------ */
/* What the rest of the API calls                                       */
/* ------------------------------------------------------------------ */

const requestSpans = new WeakMap<object, Span>();

/** An HTTP request starts: its span, which procedures will nest under. */
export function requestStarted(request: object, method: string, url: string) {
  requestSpans.set(
    request,
    tracer.startSpan(`HTTP ${method}`, {
      attributes: { "http.request.method": method, "url.path": url },
    }),
  );
}

/**
 * A route as a label: each built file of the web app is a route of its
 * own, renamed by every build, so they share one.
 */
export function routeLabel(route: string): string {
  if (route.startsWith("/assets/")) return "/assets/*";
  if (
    /\.[a-z0-9]+$/i.test(route) &&
    !route.startsWith("/api/") &&
    !route.startsWith("/trpc/")
  ) {
    return "/static";
  }
  return route;
}

/** An HTTP request was answered, in `seconds`. */
export function requestAnswered(
  request: object,
  input: { method: string; route: string; status: number; seconds: number },
): void {
  const status = `${String(Math.trunc(input.status / 100))}xx`;
  const route = routeLabel(input.route);
  httpRequests.inc({ method: input.method, route, status });
  httpDuration.observe({ method: input.method, route }, input.seconds);
  const span = requestSpans.get(request);
  if (span) {
    span.setAttribute("http.route", input.route);
    span.setAttribute("http.response.status_code", input.status);
    if (input.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
    requestSpans.delete(request);
  }
}

/** A tRPC procedure, timed and traced under its request. */
export async function measureProcedure<T extends { ok: boolean }>(
  procedure: string,
  request: object,
  body: () => Promise<T>,
): Promise<T> {
  const started = performance.now();
  const result = await traced(
    `trpc ${procedure}`,
    { "rpc.method": procedure },
    body,
    requestSpans.get(request),
  );
  procedureDuration.observe(
    { procedure, outcome: result.ok ? "ok" : "error" },
    (performance.now() - started) / 1000,
  );
  return result;
}

/** One transaction in a client's database, timed and traced. */
export async function measureSource<T>(
  source: { id: string; engine: string },
  kind: "read" | "write",
  body: () => Promise<T>,
): Promise<T> {
  const labels = { source: source.id, engine: source.engine };
  const started = performance.now();
  sourceInFlight.inc(labels);
  let outcome: "ok" | "error" | "timeout" = "ok";
  try {
    return await traced(
      `source ${kind}`,
      { "db.system.name": source.engine, "anygriddb.source": source.id },
      body,
    );
  } catch (error) {
    outcome =
      error instanceof AppError && error.code === "source_timeout"
        ? "timeout"
        : "error";
    throw error;
  } finally {
    const durationMs = performance.now() - started;
    sourceInFlight.dec(labels);
    sourceDuration.observe({ ...labels, kind, outcome }, durationMs / 1000);
    // Persisted for Administration (ROADMAP #41); Prometheus stays in memory.
    void recordSourceLoad({
      sourceId: source.id,
      kind,
      outcome,
      durationMs,
    });
  }
}

/** One background task, timed and traced. */
export async function measureJob<T>(
  task: string,
  body: () => Promise<T>,
): Promise<T> {
  const started = performance.now();
  let outcome = "ok";
  try {
    return await traced(`job ${task}`, { "anygriddb.task": task }, body);
  } catch (error) {
    outcome = "error";
    throw error;
  } finally {
    jobDuration.observe(
      { task, outcome },
      (performance.now() - started) / 1000,
    );
  }
}

/** True when `header` carries the operator's metrics token. */
export function metricsAllowed(
  token: string | undefined,
  header: string | undefined,
): boolean {
  if (!token || !header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length));
  const wanted = Buffer.from(token);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
