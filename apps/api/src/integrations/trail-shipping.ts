/**
 * The trails' copy where the database cannot reach it (ADRs 0120, 0174):
 * the change trail, the signatures, and a client's table's writes, their
 * steps and its rows' steps. Each event leaves for the instance's
 * collectors as a fingerprint: what it is (its trail, id, order, time,
 * action and authors) and a keyed digest of all it holds, never a value.
 * The whole of them goes, oldest first: the rows from before the write
 * order by their date, then the others in the order they were written.
 * They go in numbered batches that each carry the digest of the batch
 * before, so that a batch lost or changed on the way shows at the
 * collector, and an event later rewritten in the database shows against it
 * (`trail-verify.ts`).
 */
import { createHash, createHmac } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { currentKey, type KeyRing } from "../auth/key-ring.js";
import type { SyslogCollector } from "../env.js";
import { readSettings } from "../settings.js";
import { loadSiemRow, postToSiem } from "./siem.js";
import { sendTrailToSyslog, syslogNamed } from "./syslog.js";

/** Events in one batch: its syslog line stays under 8 KiB. */
export const BATCH_EVENTS = 20;
/** How long one run sends: the next minute's run takes up from there. */
const RUN_MS = 45_000;
/** The tables of the trails, with the column that dates their rows. */
const TRAIL_TABLES = [
  ["audit_events", "occurred_at"],
  ["row_signatures", "signed_at"],
  ["external_writes", "requested_at"],
  ["external_write_steps", "at"],
  ["external_status_events", "at"],
] as const;

/**
 * The indexes the batches are read by (migrations 0133, 0134, 0177), two a
 * trail: a long trail gets them after the start (`trail-index.ts`).
 */
export const TRAIL_INDEXES: Readonly<
  Record<string, { table: string; columns: string }>
> = Object.fromEntries(
  TRAIL_TABLES.flatMap(([table, written]) => [
    [
      `${table}_write_order`,
      { table, columns: "(write_order) where write_order is not null" },
    ],
    [
      `${table}_early`,
      { table, columns: `(${written}, id) where write_order is null` },
    ],
  ]),
);

/** The trails beside the change trail, as an entry names them. */
export const TRAIL_NAMES = [
  "signature",
  "client_write",
  "client_write_step",
  "client_step",
] as const;
export type TrailName = (typeof TRAIL_NAMES)[number];

/** One event as a collector gets it. */
export type TrailEntry = {
  /** Its trail; none for the change trail, as before ADR 0174. */
  trail?: TrailName;
  id: string;
  /** Its write order, as a decimal text: a bigint. None before 0.6.1. */
  order: string | null;
  /** When its transaction began, UTC, to the microsecond. */
  at: string;
  action: string;
  /** Null for a step of a client's write, which has no author. */
  userId: string | null;
  actedAs: string | null;
  /** A signer's name, as an HMAC-SHA-256 under the batch's key. */
  name?: string;
  /** HMAC-SHA-256 of everything the event holds, under the batch's key. */
  fingerprint: string;
};

export type TrailBatch = {
  source: "anygriddb";
  action: "trail_batch";
  /** 1, 2, 3…: a number missing at the collector is a batch lost. */
  batch: number;
  /** The digest of the batch before, null for the first. */
  previous: string | null;
  /** The identifier of the key the fingerprints were made with. */
  key: string;
  events: TrailEntry[];
  /** SHA-256 of the fields above but `source` and `action`. */
  digest: string;
};

/** An event as the database gives it, all it holds in one text. */
export type TrailRow = Omit<TrailEntry, "fingerprint" | "trail" | "name"> & {
  trail: TrailName | null;
  /** A signer's name as the signature holds it. */
  signer: string | null;
  content: string;
};

/** A time in UTC to the microsecond, the same text on every server. */
const atOf = (column: string) =>
  sql`to_char(${sql.ref(column)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * The five trails as one (ADR 0174), each row in the same columns: its
 * trail (none for the change trail), id, order, when it was written, its
 * action, its authors, a signer's name, and all it holds in one text, its
 * values as PostgreSQL writes JSON. An event of the change trail holds
 * what it always did: the batches sent before keep their fingerprints.
 */
export const TRAILS = sql`(
  select null::text as trail, id, write_order, occurred_at as written_at,
    action::text as action, user_id, impersonated_user_id as acted_as,
    null::text as signer,
    json_build_array(id, ${atOf("occurred_at")}, action, table_id, record_id,
      catalog_table, reason, source, old_value, new_value, write_order,
      xact_id::text)::text as content
  from audit_events
  union all
  select 'signature', id, write_order, signed_at, 'sign', user_id, null,
    display_name,
    json_build_array(id, ${atOf("signed_at")}, table_id, record_id, meaning,
      fingerprint, write_order, xact_id::text)::text
  from row_signatures
  union all
  select 'client_write', id, write_order, requested_at, action::text,
    user_id, null, null,
    json_build_array(id, ${atOf("requested_at")}, action, source_id,
      table_id, row_id, old_value, new_value, reason, source, restores,
      write_order, xact_id::text)::text
  from external_writes
  union all
  select 'client_write_step', id, write_order, at, step::text, null, null,
    null,
    json_build_array(id, write_id, step, ${atOf("at")}, detail, write_order,
      xact_id::text)::text
  from external_write_steps
  union all
  select 'client_step', id, write_order, at, action, user_id, null, null,
    json_build_array(id, ${atOf("at")}, action, table_id, row_id,
      fingerprint, detail, reason, source, write_order, xact_id::text)::text
  from external_status_events
) as trail`;

/** A row of `TRAILS` as the copy reads it. */
export const TRAIL_ROW = sql`trail.trail as "trail", trail.id::text as "id",
  trail.write_order::text as "order", ${atOf("trail.written_at")} as "at",
  trail.action as "action", trail.user_id::text as "userId",
  trail.acted_as::text as "actedAs", trail.signer as "signer",
  trail.content as "content"`;

/** The fingerprint of an event's content under a key of the trail. */
export function fingerprint(key: Buffer, content: string): string {
  return createHmac("sha256", key).update(content).digest("hex");
}

/** What a batch's digest covers, in one fixed order. */
export function batchDigest(
  batch: Omit<TrailBatch, "source" | "action" | "digest">,
): string {
  const events = batch.events.map((event) => [
    event.id,
    event.order,
    event.at,
    event.action,
    event.userId,
    event.actedAs,
    event.fingerprint,
    // Only where there is one: a batch from before keeps its digest.
    ...(event.trail === undefined ? [] : [event.trail, event.name ?? null]),
  ]);
  return createHash("sha256")
    .update(JSON.stringify([batch.batch, batch.previous, batch.key, events]))
    .digest("hex");
}

/** The batch that follows `previous`, holding these events. */
export function buildBatch(
  rows: readonly TrailRow[],
  key: { id: string; key: Buffer },
  number: number,
  previous: string | null,
): TrailBatch {
  const events = rows.map(
    ({ trail, signer, content, ...event }): TrailEntry => ({
      ...(trail === null ? {} : { trail }),
      ...event,
      ...(signer === null ? {} : { name: fingerprint(key.key, signer) }),
      fingerprint: fingerprint(key.key, content),
    }),
  );
  const fields = { batch: number, previous, key: key.id, events };
  return {
    source: "anygriddb",
    action: "trail_batch",
    ...fields,
    digest: batchDigest(fields),
  };
}

type ShippingState = {
  shippedOrder: string;
  batch: string;
  digest: string | null;
  horizonOrder: string | null;
  horizonXact: string | null;
  earlyDone: boolean;
};

/**
 * Where the copy stands, made the first time it is asked for: before the
 * first event, so that the whole trail goes.
 */
async function startingState(db: Database): Promise<ShippingState> {
  await sql`insert into trail_shipping (shipped_order) values (0)
    on conflict (id) do nothing`.execute(db);
  const { rows } =
    await sql<ShippingState>`select shipped_order::text as "shippedOrder",
      batch::text as "batch", digest, horizon_order::text as "horizonOrder",
      horizon_xact::text as "horizonXact", early_done as "earlyDone"
    from trail_shipping where id`.execute(db);
  const state = rows[0];
  if (!state) throw new Error("trail_shipping has no row");
  return state;
}

/** The database's transactions now, and the newest write order of a trail. */
export type Snapshot = { xmin: string; xmax: string; top: string | null };

/** Where a reader of a trail is, by write order, and the horizon it noted. */
export type Horizon = {
  sent: string;
  horizonOrder: string | null;
  horizonXact: string | null;
};

/**
 * How far a reader may go now, and the horizon to note when it needs one.
 * A write order is taken while an event is written, so one taken by a
 * transaction still open can be below one already seen. The newest order is
 * noted with the snapshot's horizon; once every transaction open then has
 * ended, nothing below that order can still appear, and the reader may
 * reach it. An event's transaction is taken before its write order
 * (migration 0134).
 */
export function nextHorizon(
  at: Horizon,
  now: Snapshot,
): { safe: string; noted: { order: string; xact: string } | null } {
  const noted = at.horizonXact === null ? null : BigInt(at.horizonXact);
  const passed = noted !== null && BigInt(now.xmin) >= noted;
  // A horizon past the cluster's own was noted on another cluster: the
  // database was restored. It is noted again.
  const stale = noted === null || noted > BigInt(now.xmax);
  const safe = passed && at.horizonOrder !== null ? at.horizonOrder : at.sent;
  if (!passed && !stale) return { safe, noted: null };
  return { safe, noted: { order: now.top ?? at.sent, xact: now.xmax } };
}

/** The database's transactions now, and the newest order of `tables`. */
export async function snapshotOf(
  db: Database,
  tables: readonly string[],
): Promise<Snapshot | null> {
  const { rows } = await sql<Snapshot>`select
      pg_snapshot_xmin(pg_current_snapshot())::text as "xmin",
      pg_snapshot_xmax(pg_current_snapshot())::text as "xmax",
      greatest(${sql.join(
        tables.map(
          (table) => sql`(select max(write_order) from ${sql.table(table)})`,
        ),
      )})::text as "top"`.execute(db);
  return rows[0] ?? null;
}

/** How far batches may go now, the horizon noted when it needs one. */
async function safeOrder(
  db: Database,
  state: ShippingState,
): Promise<{ safe: string; state: ShippingState }> {
  const now = await snapshotOf(
    db,
    TRAIL_TABLES.map(([table]) => table),
  );
  if (!now) return { safe: state.shippedOrder, state };
  const { safe, noted } = nextHorizon(
    {
      sent: state.shippedOrder,
      horizonOrder: state.horizonOrder,
      horizonXact: state.horizonXact,
    },
    now,
  );
  if (!noted) return { safe, state };
  await sql`update trail_shipping
    set horizon_order = ${noted.order}::bigint, horizon_xact = ${noted.xact}::xid8
    where id`.execute(db);
  return {
    safe,
    state: { ...state, horizonOrder: noted.order, horizonXact: noted.xact },
  };
}

/** The events after `after`, up to `upTo`, in the order they were written. */
async function eventsAfter(
  db: Database,
  after: string,
  upTo: string,
): Promise<TrailRow[]> {
  const { rows } = await sql<TrailRow>`select ${TRAIL_ROW} from ${TRAILS}
    where trail.write_order > ${after}::bigint
      and trail.write_order <= ${upTo}::bigint
    order by trail.write_order limit ${BATCH_EVENTS}`.execute(db);
  return rows;
}

/**
 * The next events from before the write order, by their date then their
 * id, after the last one sent. None is added any more: only the trail's
 * owner could write one without an order.
 */
async function earlyEvents(db: Database): Promise<TrailRow[]> {
  const { rows } = await sql<TrailRow>`select ${TRAIL_ROW} from ${TRAILS}
    where trail.write_order is null
      and (trail.written_at, trail.id) > (
        select coalesce(early_at, '-infinity'), coalesce(early_id, '00000000-0000-0000-0000-000000000000')
          from trail_shipping where id)
    order by trail.written_at, trail.id limit ${BATCH_EVENTS}`.execute(db);
  return rows;
}

/** Whether every index named exists and can be used. */
export async function indexesValid(
  db: Database,
  names: readonly string[],
): Promise<boolean> {
  const { rows } = await sql<{ name: string }>`select c.relname as "name"
    from pg_index i join pg_class c on c.oid = i.indexrelid
    where c.relname = any(${names}::text[]) and i.indisvalid`.execute(db);
  return names.every((name) => rows.some((row) => row.name === name));
}

/** Whether every index the batches are read by exists and can be used. */
export function trailOrderIndexed(db: Database): Promise<boolean> {
  return indexesValid(db, Object.keys(TRAIL_INDEXES));
}

export type ShipDeps = {
  db: Database;
  key: KeyRing;
  syslog: SyslogCollector | undefined;
  /** Where a batch goes; by default every collector the instance names. */
  send?: (batch: TrailBatch) => Promise<void>;
  runMs?: number;
};

/** Every collector the instance names, or null when it names none. */
async function collectors(
  deps: ShipDeps,
): Promise<((batch: TrailBatch) => Promise<void>) | null> {
  const https = (await loadSiemRow(deps.db)) !== null;
  const syslog = await syslogNamed(deps.db, deps.syslog);
  if (!https && !syslog) return null;
  // A collector that took a batch may get it again when the other failed:
  // the same number, the same content.
  return async (batch) => {
    const body = JSON.stringify(batch);
    if (https) await postToSiem(deps.db, deps.key, body);
    if (syslog) await sendTrailToSyslog(deps.db, deps.syslog, body);
  };
}

/** Sends one batch, saying when it failed. */
async function sendBatch(
  deps: ShipDeps,
  send: (batch: TrailBatch) => Promise<void>,
  rows: readonly TrailRow[],
  state: ShippingState,
): Promise<TrailBatch> {
  const made = buildBatch(
    rows,
    currentKey(deps.key, "trail"),
    Number(state.batch) + 1,
    state.digest,
  );
  try {
    await send(made);
  } catch (error) {
    await sql`update trail_shipping set failed_at = now() where id`.execute(
      deps.db,
    );
    throw error;
  }
  return made;
}

/**
 * Sends the next batch of early events, or says they are all sent. Answers
 * how many went, or null when another run moved on.
 */
async function shipEarly(
  deps: ShipDeps,
  send: (batch: TrailBatch) => Promise<void>,
  state: ShippingState,
): Promise<{ sent: number; state: ShippingState } | null> {
  const rows = await earlyEvents(deps.db);
  const last = rows.at(-1);
  if (!last) {
    await sql`update trail_shipping set early_done = true where id`.execute(
      deps.db,
    );
    return { sent: 0, state: { ...state, earlyDone: true } };
  }
  const made = await sendBatch(deps, send, rows, state);
  const moved = await sql`update trail_shipping
    set early_at = ${last.at}::timestamptz, early_id = ${last.id}::uuid,
        batch = ${made.batch}, digest = ${made.digest},
        failed_at = null, shipped_at = now()
    where id and batch = ${state.batch}::bigint`.execute(deps.db);
  if (moved.numAffectedRows !== 1n) return null;
  return {
    sent: rows.length,
    state: { ...state, batch: String(made.batch), digest: made.digest },
  };
}

/**
 * Sends the next batch of events in their write order, as far as the
 * horizon allows. Answers how many went, or null when there is nothing to
 * send yet or another run moved on.
 */
async function shipOrdered(
  deps: ShipDeps,
  send: (batch: TrailBatch) => Promise<void>,
  before: ShippingState,
): Promise<{ sent: number; state: ShippingState } | null> {
  const { safe, state } = await safeOrder(deps.db, before);
  if (BigInt(state.shippedOrder) >= BigInt(safe)) return null;
  const rows = await eventsAfter(deps.db, state.shippedOrder, safe);
  const last = rows.at(-1)?.order ?? safe;
  const made =
    rows.length > 0 ? await sendBatch(deps, send, rows, state) : null;
  const batch = made ? String(made.batch) : state.batch;
  const digest = made ? made.digest : state.digest;
  // Another run that sent the same batch has moved on: this one stops.
  const moved = await sql`update trail_shipping
    set shipped_order = ${last}::bigint, batch = ${batch}::bigint,
        digest = ${digest}, failed_at = null,
        shipped_at = case when ${made !== null}::boolean then now() else shipped_at end
    where id and batch = ${state.batch}::bigint
      and shipped_order = ${state.shippedOrder}::bigint`.execute(deps.db);
  if (moved.numAffectedRows !== 1n) return null;
  return {
    sent: rows.length,
    state: { ...state, shippedOrder: last, batch, digest },
  };
}

/**
 * Sends what the collectors do not have yet, a batch at a time, for at
 * most `runMs`. Answers how many events went. A collector that refuses
 * stops the run, and the next one sends the same batch again.
 */
export async function shipTrail(deps: ShipDeps): Promise<number> {
  if (!(await readSettings(deps.db)).trailToCollector) return 0;
  if (!(await trailOrderIndexed(deps.db))) return 0;
  // From here on the whole trail goes, a collector named now or later.
  let state = await startingState(deps.db);
  const send = deps.send ?? (await collectors(deps));
  if (!send) return 0;
  const until = Date.now() + (deps.runMs ?? RUN_MS);
  let sent = 0;
  while (Date.now() < until) {
    const step = state.earlyDone
      ? await shipOrdered(deps, send, state)
      : await shipEarly(deps, send, state);
    if (!step) break;
    sent += step.sent;
    state = step.state;
  }
  return sent;
}

export type TrailShippingStatus = {
  on: boolean;
  /** A collector is named: the HTTPS one, or syslog. */
  collector: boolean;
  /** The indexes batches are read by; a long trail gets them after the start. */
  indexed: boolean;
  batch: number;
  shippedAt: string | null;
  failedAt: string | null;
  /**
   * Events not sent yet, counted up to `WAITING_COUNTED`; null when they
   * cannot be counted cheaply.
   */
  waiting: number | null;
  /** More events wait than were counted. */
  waitingMore: boolean;
};

/**
 * How many waiting events the page counts at most: the count is read on
 * each refresh, and a trail that was never sent is the whole trail.
 */
export const WAITING_COUNTED = 100_000;

/** What Administration shows of the copy. */
export async function trailShippingStatus(
  db: Database,
  syslog: SyslogCollector | undefined,
): Promise<TrailShippingStatus> {
  const [settings, siem, named, indexed, state] = await Promise.all([
    readSettings(db),
    loadSiemRow(db),
    syslogNamed(db, syslog),
    trailOrderIndexed(db),
    db
      .selectFrom("trailShipping")
      .selectAll()
      .where("id", "=", true)
      .executeTakeFirst(),
  ]);
  let counted: number | null = null;
  if (indexed) {
    // Read where the copy stands in the database itself: its cursor keeps
    // microseconds a date in this process would lose. Each part stops one
    // past what is shown.
    const { rows } = await sql<{ waiting: string }>`select (
        (select count(*) from (select 1 from ${TRAILS}
          where trail.write_order > coalesce(
            (select shipped_order from trail_shipping where id), 0)
          limit ${WAITING_COUNTED + 1}) ordered)
        + (select count(*) from (select 1 from ${TRAILS}
            where trail.write_order is null
              and not coalesce((select early_done from trail_shipping where id), false)
              and (trail.written_at, trail.id) > (
                select coalesce(t.early_at, '-infinity'),
                       coalesce(t.early_id, '00000000-0000-0000-0000-000000000000')
                  from (select 1) one
                  left join trail_shipping t on t.id)
            limit ${WAITING_COUNTED + 1}) early)
      )::text as "waiting"`.execute(db);
    counted = Number(rows[0]?.waiting ?? 0);
  }
  return {
    on: settings.trailToCollector,
    collector: siem !== null || named,
    indexed,
    batch: state ? Number(state.batch) : 0,
    shippedAt: state?.shippedAt?.toISOString() ?? null,
    failedAt: state?.failedAt?.toISOString() ?? null,
    waiting: counted === null ? null : Math.min(counted, WAITING_COUNTED),
    waitingMore: counted !== null && counted > WAITING_COUNTED,
  };
}
