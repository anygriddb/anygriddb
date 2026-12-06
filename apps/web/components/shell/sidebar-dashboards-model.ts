/**
 * Whether the sidebar draws a base's line of dashboards. Only under the
 * base the page shows, whose list it reads: thirty bases unfolded would
 * otherwise carry thirty lines that open empty lists. There, it draws the
 * line when the base has a dashboard to open, or when the reader may make
 * one.
 */
export function showsDashboards(base: {
  current: boolean;
  manage: boolean;
  count: number;
}): boolean {
  return base.current && (base.manage || base.count > 0);
}
