/**
 * How a view's rows are read when they leave it whole, as a file or on
 * paper: under its filter, its sort and its search, with the fields it
 * shows in its order, less those the reader's rules hide.
 */
import {
  andFilters,
  AppError,
  type EngineCatalog,
  type EngineColumn,
  normalizeViewConfig,
  type PageSettings,
  type ReadSpec,
  type ViewConfig,
  viewConfigToRead,
  withPageSettings,
} from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { rulesOwner } from "./acting-context.js";
import { safeTimeZone } from "./rows.js";
import { appliedViewFilter } from "./stored-filter.js";
import { loadView } from "./views.js";

/** Visible columns of a view, in its order; every column without a view. */
export function viewColumns(
  engine: EngineCatalog,
  config: { fieldOrder?: string[]; hiddenFields?: string[] } | null,
): EngineColumn[] {
  const all = engine.table.columns;
  if (!config) return [...all];
  const order = config.fieldOrder ?? [];
  const hidden = new Set(config.hiddenFields ?? []);
  const ranked = [
    ...order.flatMap((name) => all.filter((column) => column.name === name)),
    ...all.filter((column) => !order.includes(column.name)),
  ];
  return ranked.filter((column) => !hidden.has(column.name));
}

/**
 * The read of a table, or of one of its views, as `userId` reads it: a
 * personal view is its owner's alone. A search asked wins over the
 * view's own, and settings a page holds (`settings`) over those stored.
 * `columns` holds the fields the view shows that the reader may see; a
 * read that keeps none is refused with `export_no_columns`.
 */
export async function viewReading(
  db: Database,
  engine: EngineCatalog,
  userId: string,
  query: {
    viewId?: string | undefined;
    search?: string | undefined;
    timeZone?: string | undefined;
    settings?: PageSettings | undefined;
  },
): Promise<{
  spec: Omit<ReadSpec, "limit">;
  config: ViewConfig | null;
  columns: EngineColumn[];
}> {
  let stored: ViewConfig | null = null;
  if (query.viewId) {
    const view = await loadView(db, query.viewId);
    if (
      view.tableId !== engine.table.id ||
      (view.ownerId && view.ownerId !== userId)
    ) {
      throw new AppError("invalid_view");
    }
    stored = normalizeViewConfig(view.config, view.viewType);
  }
  const config =
    stored === null && !query.settings
      ? null
      : viewConfigToRead(
          withPageSettings(stored ?? {}, query.settings),
          new Set(engine.table.columns.map((column) => column.name)),
        );
  const me = rulesOwner(userId);
  const spec: Omit<ReadSpec, "limit"> = {
    search: query.search ?? config?.search,
    timeZone: safeTimeZone(query.timeZone),
    me,
    ...(config
      ? {
          filter: andFilters(appliedViewFilter(engine, config, me)),
          sort: config.sort,
        }
      : {}),
  };
  // Fields a view hides in settings it no longer reads: none is known to
  // be shown, and none leaves.
  const columns =
    config?.unreadable?.hiddenFields !== undefined
      ? []
      : viewColumns(engine, config).filter(
          (column) => !engine.access?.hidden(engine.table.id, column.name),
        );
  if (columns.length === 0) throw new AppError("export_no_columns");
  return { spec, config, columns };
}
