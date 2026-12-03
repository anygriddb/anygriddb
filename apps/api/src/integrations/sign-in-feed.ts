/**
 * The sign-in trail at the instance's collectors (ADR 0175): each reads the
 * trail after the last event it took, in the order the events were
 * written, as far as every transaction that could still write one below
 * has ended. A collector that refuses keeps its place, and takes the same
 * event at the next run: an outage of any length loses nothing, and an
 * event may arrive twice, with the same `id`.
 */
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import type { KeyRing } from "../auth/key-ring.js";
import type { SyslogCollector } from "../env.js";
import {
  COLLECTED_ACTIONS,
  type CollectorPayload,
  loadSiemRow,
  postToSiem,
  siemBody,
} from "./siem.js";
import { sendSignInToSyslog, syslogNamed } from "./syslog.js";
import { indexesValid, nextHorizon, snapshotOf } from "./trail-shipping.js";

export const FEED_COLLECTORS = ["siem", "syslog"] as const;
export type FeedCollector = (typeof FEED_COLLECTORS)[number];

/** The index the collectors read the trail by (migration 0178). */
export const SIGN_IN_INDEXES: Readonly<
  Record<string, { table: string; columns: string }>
> = {
  auth_events_write_order: {
    table: "auth_events",
    columns: "(write_order) where write_order is not null",
  },
};

/** Events read at once; each is sent alone, and the place moved after it. */
const FEED_READ = 50;
/** How long one run sends: the next minute's run takes up from there. */
const RUN_MS = 45_000;
/**
 * A horizon just noted is passed at once when nothing writes for long: the
 * run looks again, a few times, rather than leave the event to the next.
 */
const SETTLE_MS = 100;
const SETTLE_TRIES = 10;

type Send = (payload: CollectorPayload) => Promise<void>;

export type FeedDeps = {
  db: Database;
  key: KeyRing;
  syslog: SyslogCollector | undefined;
  /** Where each collector's events go; by default where the instance says. */
  send?: Partial<Record<FeedCollector, Send>>;
  runMs?: number;
};

type FeedState = {
  sentOrder: string;
  horizonOrder: string | null;
  horizonXact: string | null;
  earlyDone: boolean;
};

type EventRow = Omit<CollectorPayload, "id"> & {
  id: string;
  order: string | null;
  /** Its date as the trail keeps it, to the microsecond: the early place. */
  writtenAt: string;
};

const EVENT_ROW = sql`id::text as "id", write_order::text as "order",
  action, user_id::text as "userId", actor_id::text as "actorId", method,
  detail, ip::text as "ip", occurred_at::text as "writtenAt",
  to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "occurredAt"`;

/** What the collector is sent of an event: never its place in the trail. */
function payloadOf(row: EventRow): CollectorPayload {
  return {
    id: row.id,
    action: row.action,
    userId: row.userId,
    actorId: row.actorId,
    method: row.method,
    detail: row.detail,
    ip: row.ip,
    occurredAt: row.occurredAt,
  };
}

const WATCHED = sql`action = any(${[...COLLECTED_ACTIONS]}::auth_action[])`;

/** Where a collector's events go, or null when the instance names none. */
async function senderOf(
  deps: FeedDeps,
  collector: FeedCollector,
): Promise<Send | null> {
  if (deps.send) return deps.send[collector] ?? null;
  if (collector === "siem") {
    if (!(await loadSiemRow(deps.db))) return null;
    return async (payload) => {
      await postToSiem(deps.db, deps.key, siemBody(payload));
    };
  }
  if (!(await syslogNamed(deps.db, deps.syslog))) return null;
  return async (payload) => {
    await sendSignInToSyslog(deps.db, deps.syslog, payload);
  };
}

/** A collector's place, made where the trail ends when it has none. */
async function placeOf(
  db: Database,
  collector: FeedCollector,
): Promise<FeedState> {
  await sql`insert into sign_in_feeds (collector, sent_order)
    values (${collector}, (select coalesce(max(write_order), 0) from auth_events))
    on conflict (collector) do nothing`.execute(db);
  const { rows } = await sql<FeedState>`select
      sent_order::text as "sentOrder", horizon_order::text as "horizonOrder",
      horizon_xact::text as "horizonXact", early_done as "earlyDone"
    from sign_in_feeds where collector = ${collector}`.execute(db);
  const state = rows[0];
  if (!state) throw new Error("sign_in_feeds has no row");
  return state;
}

/** Sends one event, saying when the collector refused it. */
async function sendEvent(
  db: Database,
  collector: FeedCollector,
  send: Send,
  row: EventRow,
): Promise<void> {
  try {
    await send(payloadOf(row));
  } catch (error) {
    await sql`update sign_in_feeds set failed_at = now()
      where collector = ${collector}`.execute(db);
    throw error;
  }
}

type Step =
  /** Another run moved this collector on: this one stops. */
  | { kind: "stop" }
  /** A horizon was just noted, and nothing is safe to send yet. */
  | { kind: "settle"; state: FeedState }
  | { kind: "sent"; sent: number; more: boolean; state: FeedState };

/**
 * Sends the events from before the write order a collector was waiting
 * for at the upgrade, by their date then their id, or says they are done.
 */
async function feedEarly(
  db: Database,
  collector: FeedCollector,
  send: Send,
  state: FeedState,
): Promise<Step> {
  const { rows } = await sql<EventRow>`select ${EVENT_ROW} from auth_events
    where write_order is null and ${WATCHED}
      and (occurred_at, id) > (
        select early_at, coalesce(early_id, '00000000-0000-0000-0000-000000000000')
          from sign_in_feeds where collector = ${collector})
    order by occurred_at, id limit ${FEED_READ}`.execute(db);
  for (const row of rows) {
    await sendEvent(db, collector, send, row);
    await sql`update sign_in_feeds
      set early_at = ${row.writtenAt}::timestamptz, early_id = ${row.id}::uuid,
          sent_at = now(), failed_at = null
      where collector = ${collector}`.execute(db);
  }
  if (rows.length === FEED_READ) {
    return { kind: "sent", sent: rows.length, more: true, state };
  }
  await sql`update sign_in_feeds set early_done = true
    where collector = ${collector}`.execute(db);
  return {
    kind: "sent",
    sent: rows.length,
    more: true,
    state: { ...state, earlyDone: true },
  };
}

/**
 * Sends the next events a collector watches, in their write order, as far
 * as the horizon allows, moving its place on after each.
 */
async function feedOrdered(
  db: Database,
  collector: FeedCollector,
  send: Send,
  before: FeedState,
): Promise<Step> {
  let state = before;
  const now = await snapshotOf(db, ["auth_events"]);
  if (!now) return { kind: "stop" };
  const { safe, noted } = nextHorizon(
    {
      sent: state.sentOrder,
      horizonOrder: state.horizonOrder,
      horizonXact: state.horizonXact,
    },
    now,
  );
  if (noted) {
    await sql`update sign_in_feeds
      set horizon_order = ${noted.order}::bigint, horizon_xact = ${noted.xact}::xid8
      where collector = ${collector}`.execute(db);
    state = { ...state, horizonOrder: noted.order, horizonXact: noted.xact };
  }
  if (BigInt(state.sentOrder) >= BigInt(safe)) {
    return noted && BigInt(noted.order) > BigInt(state.sentOrder)
      ? { kind: "settle", state }
      : { kind: "sent", sent: 0, more: false, state };
  }
  const { rows } = await sql<EventRow>`select ${EVENT_ROW} from auth_events
    where write_order > ${state.sentOrder}::bigint
      and write_order <= ${safe}::bigint and ${WATCHED}
    order by write_order limit ${FEED_READ}`.execute(db);
  let at = state.sentOrder;
  for (const row of rows) {
    await sendEvent(db, collector, send, row);
    if (!(await movePlace(db, collector, at, row.order ?? at, true))) {
      return { kind: "stop" };
    }
    at = row.order ?? at;
  }
  // Fewer than asked: nothing it watches is left up to the horizon.
  const full = rows.length === FEED_READ;
  if (!full && !(await movePlace(db, collector, at, safe, false))) {
    return { kind: "stop" };
  }
  return {
    kind: "sent",
    sent: rows.length,
    more: true,
    state: { ...state, sentOrder: full ? at : safe },
  };
}

/** Moves a collector's place from `from` to `to`, unless another run did. */
async function movePlace(
  db: Database,
  collector: FeedCollector,
  from: string,
  to: string,
  sent: boolean,
): Promise<boolean> {
  const moved = await sql`update sign_in_feeds
    set sent_order = ${to}::bigint, failed_at = null,
        sent_at = case when ${sent}::boolean then now() else sent_at end
    where collector = ${collector} and sent_order = ${from}::bigint`.execute(
    db,
  );
  return moved.numAffectedRows === 1n;
}

/** One collector's run: what it has not taken, until `until`. */
async function feedOne(
  deps: FeedDeps,
  collector: FeedCollector,
  until: number,
): Promise<number> {
  const send = await senderOf(deps, collector);
  if (!send) {
    // Named again later, it starts from then.
    await sql`delete from sign_in_feeds where collector = ${collector}`.execute(
      deps.db,
    );
    return 0;
  }
  let state = await placeOf(deps.db, collector);
  let sent = 0;
  let settled = 0;
  while (Date.now() < until) {
    const step = state.earlyDone
      ? await feedOrdered(deps.db, collector, send, state)
      : await feedEarly(deps.db, collector, send, state);
    if (step.kind === "stop") break;
    state = step.state;
    if (step.kind === "settle") {
      if (settled >= SETTLE_TRIES) break;
      settled += 1;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      continue;
    }
    sent += step.sent;
    if (!step.more) break;
  }
  return sent;
}

/**
 * Sends each collector what it has not taken, for at most `runMs`, and
 * answers how many events went. A collector that refuses stops its own
 * run, not the other's; the first refusal is thrown once both have run.
 */
export async function feedSignIns(deps: FeedDeps): Promise<number> {
  if (!(await indexesValid(deps.db, Object.keys(SIGN_IN_INDEXES)))) return 0;
  const until = Date.now() + (deps.runMs ?? RUN_MS);
  let sent = 0;
  let refused: { error: unknown } | null = null;
  for (const collector of FEED_COLLECTORS) {
    try {
      sent += await feedOne(deps, collector, until);
    } catch (error) {
      refused ??= { error };
    }
  }
  if (refused) throw refused.error;
  return sent;
}
