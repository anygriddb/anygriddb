/**
 * A zone's offsets from UTC where MySQL and MariaDB cannot say them (ADR
 * 0187). CONVERT_TZ leaves a value as it is once it falls outside the range
 * of TIMESTAMP, before 1970 on both and after 2038 on MariaDB, even between
 * two fixed offsets; and MySQL's own zone tables end in 2037, so it reads
 * no summer time after. Outside the span it converts, an instant's offset
 * comes from this process's IANA data, read once a zone.
 */
import { isTimeZone } from "../field-config";

/** The span CONVERT_TZ converts on every version, in UTC as in any wall clock. */
export const CONVERTED_SPAN = {
  from: "1970-01-02 00:00:00",
  until: "2038-01-01 00:00:00",
} as const;

const SPAN_FROM = Date.UTC(1970, 0, 2);
const SPAN_UNTIL = Date.UTC(2038, 0, 1);
/** Before 1800 no zone had left its local mean time; after 2100, 2100's rules hold. */
const HISTORY_FROM = Date.UTC(1800, 0, 1);
const HISTORY_UNTIL = Date.UTC(2101, 0, 1);
const DAY = 86_400_000;

/** From `at` (UTC, in milliseconds), the zone is `offset` seconds east of UTC. */
type ZoneShift = { at: number; offset: number };

/** A zone's offset before its first shift, then each shift outside the span. */
export type ZoneHistory = { first: number; shifts: readonly ZoneShift[] };

const histories = new Map<string, ZoneHistory>();

function offsetReader(zone: string): (at: number) => number {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  return (at) => {
    const parts = new Map<string, string>(
      format.formatToParts(new Date(at)).map((part) => [part.type, part.value]),
    );
    const field = (name: string) => Number(parts.get(name));
    const wall = Date.UTC(
      field("year"),
      field("month") - 1,
      field("day"),
      field("hour"),
      field("minute"),
      field("second"),
    );
    return Math.round((wall - Math.floor(at / 1000) * 1000) / 1000);
  };
}

/** The shifts between `from` and `until`, a day apart at most, each to the second. */
function shiftsBetween(
  offsetAt: (at: number) => number,
  from: number,
  until: number,
): ZoneShift[] {
  const shifts: ZoneShift[] = [];
  let before = offsetAt(from);
  for (let at = from + DAY; at <= until; at += DAY) {
    const offset = offsetAt(at);
    if (offset === before) continue;
    let low = at - DAY;
    let high = at;
    while (high - low > 1000) {
      const middle = Math.floor((low + high) / 2000) * 1000;
      if (offsetAt(middle) === before) low = middle;
      else high = middle;
    }
    shifts.push({ at: high, offset });
    before = offset;
  }
  return shifts;
}

/**
 * The offsets of `zone` outside the span CONVERT_TZ converts, or undefined
 * for a name that is not a zone. Inside the span they are left to the
 * engine, whose zone tables the rest of its reads use.
 */
export function zoneHistory(zone: string): ZoneHistory | undefined {
  const known = histories.get(zone);
  if (known) return known;
  if (!isTimeZone(zone)) return undefined;
  const offsetAt = offsetReader(zone);
  const history: ZoneHistory = {
    first: offsetAt(HISTORY_FROM),
    shifts: [
      ...shiftsBetween(offsetAt, HISTORY_FROM, SPAN_FROM + DAY),
      // Where the span ends, the zone's offset there, then its shifts.
      { at: SPAN_UNTIL - DAY, offset: offsetAt(SPAN_UNTIL - DAY) },
      ...shiftsBetween(offsetAt, SPAN_UNTIL - DAY, HISTORY_UNTIL),
    ],
  };
  histories.set(zone, history);
  return history;
}

/** The offset `history` gives at the instant `at` (UTC, in milliseconds). */
export function offsetAt(history: ZoneHistory, at: number): number {
  let offset = history.first;
  for (const shift of history.shifts) {
    if (shift.at > at) break;
    offset = shift.offset;
  }
  return offset;
}

/** Whether CONVERT_TZ converts the instant `at` (UTC, in milliseconds). */
export function insideConvertedSpan(at: number): boolean {
  return at >= SPAN_FROM && at < SPAN_UNTIL;
}
