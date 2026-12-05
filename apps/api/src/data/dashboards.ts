import { rulesOwner } from "./acting-context.js";
import {
  type AggregateFn,
  AppError,
  type Binding,
  effectiveTableRole,
  roleGrants,
  buildAggregates,
  buildGroupAggregates,
  buildHistogram,
  type ChartOrder,
  type ChartPeriod,
  type ChartType,
  type CreateDashboardInput,
  dashboardWidgetConfigSchema,
  DEFAULT_HISTOGRAM_BINS,
  decimalToNumber,
  type EngineCatalog,
  MAX_CHART_CATEGORIES,
  type MetricFn,
  normalizeViewConfig,
  type ReadSpec,
  viewConfigToRead,
  type UpsertWidgetInput,
  WIDGET_SIZES,
  firstFreeSpot,
  widgetConfigForReader,
  ceilingOf,
} from "@anygriddb/core";
import type { Database, DashboardRow, WidgetRow } from "@anygriddb/db";
import { readerAccess, readerEngine } from "./acl.js";
import { withAudit } from "./audit-context.js";
import { liveColumnNames, liveTable, liveView } from "./live.js";
import { appliedStoredFilter } from "./stored-filter.js";
import {
  aggregateRows,
  guardingLongJoins,
  readPage,
  readTransaction,
  safeTimeZone,
} from "./rows.js";
import { applyControlPlaneReadSpec } from "../sources/control-plane-read-filter.js";
import { loadView } from "./views.js";
import { type GroupedColumn, keyOrder, keyText } from "./group-keys.js";
import { type PivotTable, readPivot } from "./pivot.js";
export async function listDashboards(db: Database, baseId: string) {
  return db
    .selectFrom("dashboards")
    .select(["id", "name", "description", "position", "updatedAt"])
    .where("baseId", "=", baseId)
    .orderBy("position", "asc")
    .orderBy("createdAt", "asc")
    .execute();
}

/**
 * Of these dashboards of a base, those whose every widget reads a table
 * the reader may read: what someone reached through some of its tables
 * is shown of them (ADR 0131).
 */
export async function dashboardsReadable(
  db: Database,
  bindings: readonly Binding[],
  baseId: string,
  dashboardIds: readonly string[],
): Promise<Set<string>> {
  if (dashboardIds.length === 0) return new Set();
  const widgets = await db
    .selectFrom("dashboardWidgets")
    .select(["dashboardId", "config"])
    .where("dashboardId", "in", dashboardIds)
    .execute();
  const shown = new Set(dashboardIds);
  for (const widget of widgets) {
    const tableId = widget.config.tableId;
    if (
      typeof tableId !== "string" ||
      !roleGrants(effectiveTableRole(bindings, tableId, baseId), "rows.read")
    ) {
      shown.delete(widget.dashboardId);
    }
  }
  return shown;
}

export async function getDashboard(db: Database, dashboardId: string) {
  const dashboard = await loadDashboard(db, dashboardId);
  const widgets = await db
    .selectFrom("dashboardWidgets")
    .selectAll()
    .where("dashboardId", "=", dashboardId)
    .orderBy("y", "asc")
    .orderBy("x", "asc")
    .execute();
  return { dashboard, widgets };
}

/** A dashboard's widgets, saying nothing of a field hidden from the reader. */
export function widgetsForReader(
  reader: { userId: string; bindings: readonly Binding[] },
  baseId: string,
  widgets: readonly WidgetRow[],
): WidgetRow[] {
  const tableOf = (widget: WidgetRow): string | undefined => {
    const id = widget.config.tableId;
    return typeof id === "string" ? id : undefined;
  };
  const tables = [...new Set(widgets.flatMap((item) => tableOf(item) ?? []))];
  const access = readerAccess(
    reader,
    tables.map((id) => ({ id, baseId })),
  );
  if (!access) return [...widgets];
  return widgets.map((widget) => {
    const tableId = tableOf(widget);
    return tableId === undefined
      ? widget
      : {
          ...widget,
          config: widgetConfigForReader(widget.config, (name) =>
            access.hidden(tableId, name),
          ),
        };
  });
}

export async function loadDashboard(
  db: Database,
  dashboardId: string,
): Promise<DashboardRow> {
  const row = await db
    .selectFrom("dashboards")
    .selectAll()
    .where("id", "=", dashboardId)
    .executeTakeFirst();
  if (!row) throw new AppError("unknown_dashboard");
  return row;
}

export async function createDashboard(
  db: Database,
  userId: string,
  input: CreateDashboardInput,
  source = "web",
) {
  const existing = await db
    .selectFrom("dashboards")
    .select("position")
    .where("baseId", "=", input.baseId)
    .execute();
  const position =
    existing.length === 0
      ? 0
      : Math.max(...existing.map((row) => row.position)) + 1;
  const created = await withAudit(db, { userId, source }, (tx) =>
    tx
      .insertInto("dashboards")
      .values({
        baseId: input.baseId,
        name: input.name,
        description: input.description,
        position,
      })
      .returningAll()
      .executeTakeFirst(),
  );
  if (!created) throw new Error("Internal error");
  return created;
}

export async function updateDashboard(
  db: Database,
  userId: string,
  input: {
    dashboardId: string;
    name?: string;
    description?: string | null;
  },
  source = "web",
) {
  const updated = await withAudit(db, { userId, source }, (tx) =>
    tx
      .updateTable("dashboards")
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        updatedAt: new Date(),
      })
      .where("id", "=", input.dashboardId)
      .returningAll()
      .executeTakeFirst(),
  );
  if (!updated) throw new AppError("unknown_dashboard");
  return updated;
}

export async function deleteDashboard(
  db: Database,
  userId: string,
  dashboardId: string,
) {
  const deleted = await withAudit(db, { userId, source: "web" }, (tx) =>
    tx
      .deleteFrom("dashboards")
      .where("id", "=", dashboardId)
      .returning("id")
      .execute(),
  );
  if (deleted.length === 0) throw new AppError("unknown_dashboard");
}

export async function reorderDashboards(
  db: Database,
  userId: string,
  baseId: string,
  order: readonly string[],
): Promise<void> {
  const rows = await db
    .selectFrom("dashboards")
    .select("id")
    .where("baseId", "=", baseId)
    .execute();
  const ids = new Set(rows.map((row) => row.id));
  if (order.length !== ids.size || order.some((id) => !ids.has(id))) {
    throw new AppError("invalid_order");
  }
  await withAudit(db, { userId, source: "web" }, async (tx) => {
    for (const [index, id] of order.entries()) {
      await tx
        .updateTable("dashboards")
        .set({ position: index, updatedAt: new Date() })
        .where("id", "=", id)
        .execute();
    }
  });
}

async function assertTableInBase(
  db: Database,
  baseId: string,
  tableId: string,
): Promise<void> {
  const table = await db
    .selectFrom("dataTables")
    .select("id")
    .where("id", "=", tableId)
    .where("baseId", "=", baseId)
    .where(liveTable())
    .executeTakeFirst();
  if (!table) throw new AppError("unknown_table");
}

async function assertViewInTable(
  db: Database,
  tableId: string,
  viewId: string | undefined,
): Promise<void> {
  if (!viewId) return;
  const view = await db
    .selectFrom("views")
    .select("id")
    .where("id", "=", viewId)
    .where("tableId", "=", tableId)
    .where(liveView())
    .executeTakeFirst();
  if (!view) throw new AppError("unknown_view");
}

export async function upsertWidget(
  db: Database,
  userId: string,
  baseId: string,
  input: UpsertWidgetInput,
  source = "web",
) {
  const parsed = dashboardWidgetConfigSchema.parse({
    kind: input.kind,
    config: input.config,
  });
  await assertTableInBase(db, baseId, parsed.config.tableId);
  await assertViewInTable(
    db,
    parsed.config.tableId,
    "viewId" in parsed.config ? parsed.config.viewId : undefined,
  );
  const fields = {
    kind: input.kind,
    title: input.title,
    config: parsed.config as Record<string, unknown>,
  };
  // What the caller said of the place and the size, and nothing else.
  const given = {
    ...(input.x === undefined ? {} : { x: input.x }),
    ...(input.y === undefined ? {} : { y: input.y }),
    ...(input.w === undefined ? {} : { w: input.w }),
    ...(input.h === undefined ? {} : { h: input.h }),
  };

  if (input.widgetId) {
    const widgetId = input.widgetId;
    const updated = await withAudit(db, { userId, source }, async (tx) => {
      const row = await tx
        .updateTable("dashboardWidgets")
        .set({ ...fields, ...given })
        .where("id", "=", widgetId)
        .where("dashboardId", "=", input.dashboardId)
        .returningAll()
        .executeTakeFirst();
      if (!row) throw new AppError("unknown_widget");
      await tx
        .updateTable("dashboards")
        .set({ updatedAt: new Date() })
        .where("id", "=", input.dashboardId)
        .execute();
      return row;
    });
    return updated;
  }

  const created = await withAudit(db, { userId, source }, async (tx) => {
    // A widget made with no place takes the first free spot on the
    // twelve-column grid (beside a figure, not always under it).
    const size = WIDGET_SIZES[input.kind];
    const spot =
      input.x === undefined || input.y === undefined
        ? firstFreeSpot(
            await tx
              .selectFrom("dashboardWidgets")
              .select(["x", "y", "w", "h"])
              .where("dashboardId", "=", input.dashboardId)
              .execute(),
            size,
          )
        : undefined;
    const row = await tx
      .insertInto("dashboardWidgets")
      .values({
        dashboardId: input.dashboardId,
        ...fields,
        ...size,
        x: spot?.x ?? 0,
        y: spot?.y ?? 0,
        ...given,
      })
      .returningAll()
      .executeTakeFirst();
    if (!row) throw new Error("Internal error");
    await tx
      .updateTable("dashboards")
      .set({ updatedAt: new Date() })
      .where("id", "=", input.dashboardId)
      .execute();
    return row;
  });
  return created;
}

export async function deleteWidget(
  db: Database,
  userId: string,
  dashboardId: string,
  widgetId: string,
) {
  await withAudit(db, { userId, source: "web" }, async (tx) => {
    const deleted = await tx
      .deleteFrom("dashboardWidgets")
      .where("id", "=", widgetId)
      .where("dashboardId", "=", dashboardId)
      .returning("id")
      .execute();
    if (deleted.length === 0) throw new AppError("unknown_widget");
    await tx
      .updateTable("dashboards")
      .set({ updatedAt: new Date() })
      .where("id", "=", dashboardId)
      .execute();
  });
}

export async function layoutWidgets(
  db: Database,
  userId: string,
  dashboardId: string,
  widgets: ReadonlyArray<{
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }>,
) {
  if (widgets.length === 0) return;
  // A layout is applied whole, or not at all.
  await withAudit(db, { userId, source: "web" }, async (tx) => {
    for (const widget of widgets) {
      const moved = await tx
        .updateTable("dashboardWidgets")
        .set({ x: widget.x, y: widget.y, w: widget.w, h: widget.h })
        .where("id", "=", widget.id)
        .where("dashboardId", "=", dashboardId)
        .returning("id")
        .executeTakeFirst();
      if (!moved) throw new AppError("unknown_widget");
    }
    await tx
      .updateTable("dashboards")
      .set({ updatedAt: new Date() })
      .where("id", "=", dashboardId)
      .execute();
  });
}

/**
 * The rows a chart or a pivot table reads: its view's, as its reader may
 * read them; `null` when a filter on fields kept in AnyGridDB keeps no row
 * of a client's table. That filter resolves to row ids first, as in the
 * grid (ADR 0046).
 */
async function widgetScope(
  db: Database,
  engine: EngineCatalog,
  input: {
    tableId: string;
    viewId: string | undefined;
    userId: string;
    timeZone: string;
  },
): Promise<ReadSpec | null> {
  const spec = await viewFilterSpec(
    db,
    engine,
    input.tableId,
    input.viewId,
    input.userId,
    input.timeZone,
  );
  const viewed: ReadSpec = {
    filter: spec.filter,
    search: spec.search,
    timeZone: input.timeZone,
    me: spec.me,
    limit: 1,
  };
  return engine.table.external
    ? applyControlPlaneReadSpec(db, engine, viewed)
    : viewed;
}

async function viewFilterSpec(
  db: Database,
  engine: EngineCatalog,
  tableId: string,
  viewId: string | undefined,
  userId: string,
  timeZone: string,
  extra?: Partial<ReadSpec>,
): Promise<Omit<ReadSpec, "limit"> & { limit: number }> {
  let filter: ReadSpec["filter"];
  let search: string | undefined;
  if (viewId) {
    const view = await loadView(db, viewId);
    if (view.tableId !== tableId || (view.ownerId && view.ownerId !== userId)) {
      throw new AppError("invalid_view");
    }
    const config = viewConfigToRead(
      normalizeViewConfig(view.config, view.viewType),
      await liveColumnNames(db, tableId),
    );
    // A widget counts the rows its view keeps: never more, when the
    // view's filter does not read as written.
    filter = appliedStoredFilter(engine, config, rulesOwner(userId));
    search = config.search;
  }
  return {
    filter,
    search,
    timeZone,
    me: rulesOwner(userId),
    limit: 1,
    ...extra,
  };
}

/**
 * The value a field holds in the last of the rows read: the row whose
 * `orderBy` is the greatest and, among several, the one made last. A row
 * where either field is empty is passed over: a figure says the last
 * value known. One read of one row, where the rows live.
 */
export async function lastValue(
  db: Database,
  engine: EngineCatalog,
  spec: Omit<ReadSpec, "limit">,
  item: { column: string; orderBy: string },
): Promise<unknown> {
  const filled = [item.orderBy, item.column].map((column) => ({
    column,
    op: "is_not_empty" as const,
  }));
  const page = await readPage(
    db,
    engine,
    {
      ...spec,
      filter: {
        conjunction: "and",
        conditions: [...(spec.filter ? [spec.filter] : []), ...filled],
      },
      sort: [{ column: item.orderBy, direction: "desc" }],
      newestFirst: true,
      fields: [item.column],
      limit: 1,
    },
    { total: false, groups: "none" },
  );
  return page.rows[0]?.[item.column] ?? null;
}

export async function widgetData(
  deps: { db: Database },
  input: {
    widget: WidgetRow;
    userId: string;
    bindings: readonly Binding[];
    canReadTable: (tableId: string) => boolean;
    timeZone: string;
  },
): Promise<
  | { kind: "metric"; value: unknown; fn: MetricFn; column: string }
  | ({
      kind: "chart";
      chartType: ChartType;
      fn: AggregateFn;
      keyTypes: { category: string | null; series: string | null };
      /**
       * A histogram's least and greatest value: its bins share what lies
       * between them equally, and the reader's page names each bin.
       */
      bounds: { lo: number; hi: number } | null;
      /** Series side by side, where they would stand one on another. */
      sideBySide: boolean;
      /**
       * What a category of dates covers past a day: its key is the first
       * day of that week, month, quarter, or year.
       */
      period: Exclude<ChartPeriod, "day"> | null;
    } & ReturnType<typeof chartSeries>)
  | ({
      kind: "pivot";
      fn: AggregateFn;
      /** The grouped fields' types: their keys read in the reader's language. */
      keyTypes: { row: string | null; column: string | null };
      /** What a line or a column of dates covers past a day. */
      periods: {
        row: Exclude<ChartPeriod, "day"> | null;
        column: Exclude<ChartPeriod, "day"> | null;
      };
    } & PivotTable)
  | { kind: "view_embed"; tableId: string; viewId: string }
> {
  const parsed = dashboardWidgetConfigSchema.parse({
    kind: input.widget.kind,
    config: input.widget.config,
  });
  if (!input.canReadTable(parsed.config.tableId)) {
    throw new AppError("access_denied");
  }

  if (parsed.kind === "view_embed") {
    // A view in the trash is said here, once: the page would ask for
    // its rows and be refused, again each time the table changes.
    await assertViewInTable(
      deps.db,
      parsed.config.tableId,
      parsed.config.viewId,
    );
    return {
      kind: "view_embed",
      tableId: parsed.config.tableId,
      viewId: parsed.config.viewId,
    };
  }

  // Widgets read as the viewer: their roles, field rules, and row rules.
  const { engine } = await readerEngine(deps.db, parsed.config.tableId, {
    userId: input.userId,
    bindings: input.bindings,
  });
  const timeZone = safeTimeZone(input.timeZone);
  const hiddenField = (name: string | undefined) =>
    name !== undefined &&
    engine.access?.hidden(parsed.config.tableId, name) === true;

  if (parsed.kind === "metric") {
    const { column, fn, orderBy } = parsed.config;
    const shownColumn = hiddenField(column) ? "" : column;
    const spec = await viewFilterSpec(
      deps.db,
      engine,
      parsed.config.tableId,
      parsed.config.viewId,
      input.userId,
      timeZone,
    );
    if (fn !== "last") {
      const [value] = await aggregateRows(deps.db, engine, spec, [
        { column, fn },
      ]);
      return { kind: "metric", value, fn, column: shownColumn };
    }
    if (!orderBy) throw new AppError("invalid_arguments");
    const value = await lastValue(deps.db, engine, spec, { column, orderBy });
    return { kind: "metric", value, fn, column: shownColumn };
  }

  const scoped = await widgetScope(deps.db, engine, {
    tableId: parsed.config.tableId,
    viewId: parsed.config.viewId,
    userId: input.userId,
    timeZone,
  });
  // The client formats keys in the reader's language: a checkbox, a date.
  const typeOf = (name: string | undefined) =>
    hiddenField(name)
      ? null
      : (engine.table.columns.find((column) => column.name === name)
          ?.fieldType ?? null);

  if (parsed.kind === "pivot") {
    const pivot = parsed.config;
    const past = (period: ChartPeriod | undefined) =>
      period === undefined || period === "day" ? null : period;
    return {
      kind: "pivot",
      fn: pivot.fn,
      keyTypes: {
        row: typeOf(pivot.rowsBy),
        column: pivot.columnsBy === undefined ? null : typeOf(pivot.columnsBy),
      },
      periods: {
        row: past(pivot.rowsPeriod),
        column:
          pivot.columnsBy === undefined ? null : past(pivot.columnsPeriod),
      },
      ...(await readPivot(deps.db, engine, scoped, pivot)),
    };
  }

  const config = parsed.config;

  if (config.chartType === "histogram") {
    const column = config.column;
    if (!column) throw new AppError("invalid_arguments");
    const bins = config.bins ?? DEFAULT_HISTOGRAM_BINS;
    // The least and the greatest value, then the bins between them, read
    // in one transaction: a row written meanwhile is in both or neither.
    const found =
      scoped === null
        ? null
        : await guardingLongJoins(engine, (guarded) =>
            readTransaction(deps.db, guarded, async (run) => {
              const { limit: _limit, ...within } = scoped;
              const [edges] = await run(
                buildAggregates(guarded, within, [
                  { column, fn: "min" },
                  { column, fn: "max" },
                ]),
              );
              const lo = decimalToNumber(edges?.a0);
              const hi = decimalToNumber(edges?.a1);
              // No value at all, or one past what a chart's axis holds.
              if (
                lo === undefined ||
                hi === undefined ||
                !Number.isFinite(lo) ||
                !Number.isFinite(hi)
              ) {
                return null;
              }
              return {
                lo,
                hi,
                rows: await run(
                  buildHistogram(guarded, within, { column, lo, hi, bins }),
                ),
              };
            }),
          );
    return {
      kind: "chart",
      chartType: "histogram",
      fn: "count_all",
      keyTypes: { category: typeOf(column), series: null },
      bounds: found ? { lo: found.lo, hi: found.hi } : null,
      sideBySide: false,
      period: null,
      ...histogramSeries(
        found?.rows.map((row) => ({ bin: row.k0, rows: row.a0 })) ?? [],
        // Every value the same: one bin holds them all.
        found ? (found.lo === found.hi ? 1 : bins) : 0,
      ),
    };
  }

  const groupBy = config.groupBy;
  if (!groupBy) throw new AppError("invalid_arguments");
  // Dates grouped by more than a day: the engine brings each back to
  // the first day of its week, month, quarter, or year.
  const span =
    config.period === undefined || config.period === "day"
      ? undefined
      : config.period;
  const groups = [
    groupBy,
    ...(config.seriesBy && config.seriesBy !== groupBy
      ? [config.seriesBy]
      : []),
  ];
  // Computed by the engine the rows live in (ADR 0005): one aggregate per
  // group, not the rows themselves.
  const rows =
    scoped === null
      ? []
      : await guardingLongJoins(engine, (guarded) =>
          readTransaction(deps.db, guarded, (run) => {
            const { limit: _limit, ...within } = scoped;
            return run(
              buildGroupAggregates(guarded, within, {
                groups,
                item: { column: config.column ?? groupBy, fn: config.fn },
                spans: [span],
              }),
            );
          }),
        );
  return {
    kind: "chart",
    chartType: config.chartType,
    fn: config.fn,
    keyTypes: {
      category: typeOf(groupBy),
      series: groups.length > 1 ? typeOf(config.seriesBy) : null,
    },
    bounds: null,
    period: span ?? null,
    sideBySide: config.sideBySide === true,
    ...chartSeries(
      engine.table.columns,
      {
        groupBy,
        seriesBy: config.seriesBy,
        fn: config.fn,
        order: config.order,
        limit: config.limit,
      },
      rows.map((row) => ({
        key: row.k0,
        series: groups.length > 1 ? row.k1 : undefined,
        value: row.a0,
      })),
    ),
  };
}

/**
 * A histogram's bins in their order, each named by its place from 0, with
 * the rows the database counted in it: a bin no row fell in holds none,
 * and draws at zero, which is what it says.
 */
export function histogramSeries(
  rows: ReadonlyArray<{ bin: unknown; rows: unknown }>,
  bins: number,
): ReturnType<typeof chartSeries> {
  const counted = new Map<number, number>();
  for (const row of rows) {
    const bin = decimalToNumber(row.bin);
    const count = decimalToNumber(row.rows);
    if (bin === undefined || count === undefined) continue;
    counted.set(bin, (counted.get(bin) ?? 0) + count);
  }
  const places = Array.from({ length: bins }, (_, index) => index);
  return {
    categories: places.map(String),
    series: [{ name: "", values: places.map((bin) => counted.get(bin) ?? 0) }],
    omitted: { categories: 0, series: 0 },
  };
}

/** Series drawn, at most: more fold into "Others". */
const MAX_SERIES = ceilingOf("chart.series");
/** Aggregates that add up: series past the limit fold into one. */
const ADDITIVE = new Set<AggregateFn>([
  "count_all",
  "count_empty",
  "count_filled",
  "sum",
  "checked",
  "unchecked",
]);

/**
 * The chart's categories and series from one aggregate per group: values
 * as numbers (only drawing turns an exact decimal into one), a missing
 * pair as null. Past eight series, the smallest fold into "Others" when
 * the aggregate adds up, and are left out otherwise.
 */
export function chartSeries(
  columns: readonly GroupedColumn[],
  config: {
    groupBy: string;
    seriesBy?: string | undefined;
    fn: AggregateFn;
    /** By value, greatest first; the field's own order unless said. */
    order?: ChartOrder | undefined;
    /** The categories drawn, the first of that order. */
    limit?: number | undefined;
  },
  rows: ReadonlyArray<{ key: unknown; series: unknown; value: unknown }>,
): {
  categories: string[];
  series: Array<{ name: string; values: Array<number | null> }>;
  omitted: { categories: number; series: number };
} {
  // A group whose values are all empty has no value: it draws nothing,
  // rather than a bar at zero.
  const byKey = new Map<string, Map<string, number | null>>();
  const seriesTotal = new Map<string, number>();
  for (const row of rows) {
    const key = keyText(row.key);
    const name = row.series === undefined ? "" : keyText(row.series);
    const value = decimalToNumber(row.value) ?? null;
    const cell = byKey.get(key) ?? new Map<string, number | null>();
    const before = cell.get(name) ?? null;
    cell.set(name, value === null ? before : (before ?? 0) + value);
    byKey.set(key, cell);
    seriesTotal.set(name, (seriesTotal.get(name) ?? 0) + Math.abs(value ?? 0));
  }
  const ownOrder = keyOrder(columns, config.groupBy);
  // A category's value across its series: their total when the measure
  // adds up, the greatest of them otherwise. One without a value is last.
  const worth = new Map<string, number>();
  for (const [key, cell] of byKey) {
    const values = [...cell.values()].filter(
      (value): value is number => value !== null,
    );
    if (values.length === 0) continue;
    worth.set(
      key,
      ADDITIVE.has(config.fn)
        ? values.reduce((sum, value) => sum + value, 0)
        : Math.max(...values),
    );
  }
  const byValue = (left: string, right: string) => {
    const a = worth.get(left);
    const b = worth.get(right);
    if (a === undefined || b === undefined) {
      return a === b ? ownOrder(left, right) : a === undefined ? 1 : -1;
    }
    return b - a || ownOrder(left, right);
  };
  const allCategories = [...byKey.keys()].sort(
    config.order === "value" ? byValue : ownOrder,
  );
  const categories = allCategories.slice(
    0,
    Math.min(config.limit ?? MAX_CHART_CATEGORIES, MAX_CHART_CATEGORIES),
  );
  const ranked = [...seriesTotal.keys()].sort(
    (left, right) =>
      (seriesTotal.get(right) ?? 0) - (seriesTotal.get(left) ?? 0),
  );
  const fold = ranked.length > MAX_SERIES;
  const kept = new Set(ranked.slice(0, fold ? MAX_SERIES - 1 : MAX_SERIES));
  const names = [...kept].sort(keyOrder(columns, config.seriesBy));
  const series = names.map((name) => ({
    name,
    values: categories.map((key) => byKey.get(key)?.get(name) ?? null),
  }));
  const rest = ranked.filter((name) => !kept.has(name));
  if (fold && ADDITIVE.has(config.fn)) {
    series.push({
      name: "(autres)",
      values: categories.map((key) => {
        const cell = byKey.get(key);
        const values = rest
          .map((name) => cell?.get(name) ?? null)
          .filter((value): value is number => value !== null);
        return values.length > 0
          ? values.reduce((sum, value) => sum + value, 0)
          : null;
      }),
    });
  }
  return {
    categories,
    series,
    omitted: {
      categories: allCategories.length - categories.length,
      series: fold && !ADDITIVE.has(config.fn) ? rest.length : 0,
    },
  };
}
