/** What the app has to say to everyone in it, by who needs it first. */
export const NOTICE_ORDER = [
  "acting",
  "maintenance",
  "connection",
  "announcement",
] as const;

export type NoticeKind = (typeof NOTICE_ORDER)[number];

/**
 * The notices in the order the zone shows them: one acting as someone
 * else first, then maintenance, a lost connection, and the instance's
 * announcement last.
 */
export function orderNotices<T extends { kind: NoticeKind }>(
  notices: readonly T[],
): T[] {
  return [...notices].sort(
    (a, b) => NOTICE_ORDER.indexOf(a.kind) - NOTICE_ORDER.indexOf(b.kind),
  );
}

/** Where a browser keeps the announcement its reader dismissed. */
export const DISMISSED_KEY = "ag_announcement_dismissed";

/**
 * Whether the announcement shows: a dismissed one stays away until its
 * text changes, and an empty one never shows.
 */
export function announcementShown(
  text: string | null | undefined,
  dismissed: string | null,
): text is string {
  return typeof text === "string" && text.trim() !== "" && text !== dismissed;
}
