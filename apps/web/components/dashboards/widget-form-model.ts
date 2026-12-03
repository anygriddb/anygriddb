/**
 * What the form of a dashboard's widget holds, what each of its lists
 * shows, and the settings it saves. The lists are worked out from what
 * was chosen whenever the form is drawn (`fieldShown`): a list with no
 * empty choice shows its first entry whatever the form holds, and the
 * form saves what its lists show.
 */
import { DEFAULT_HISTOGRAM_BINS, MAX_CHART_CATEGORIES } from "@anygriddb/core";
import type { CatalogColumn } from "../../lib/types";
import { canGroupBy } from "../table/field-roles";
import { groupsDates } from "./span-label";
import {
  categoriesAsked,
  embeddedViewId,
  fieldKept,
  fieldShown,
  groupChoices,
  measurableFields,
  measureAddsUp,
  measureShown,
  orderingFields,
} from "./widget-view";

export const WIDGET_KINDS = ["metric", "chart", "pivot", "view_embed"] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];

export function isWidgetKind(value: string): value is WidgetKind {
  return WIDGET_KINDS.some((kind) => kind === value);
}

const CHART_STYLES = [
  "bar",
  "bar_horizontal",
  "line",
  "area",
  "pie",
  "histogram",
] as const;
export type ChartStyle = (typeof CHART_STYLES)[number];

export function isChartStyle(value: string): value is ChartStyle {
  return CHART_STYLES.some((style) => style === value);
}

export function configString(
  config: Record<string, unknown>,
  key: string,
): string {
  const value = config[key];
  return typeof value === "string" ? value : "";
}

/** A widget as the form saves it. */
export type WidgetDraft = {
  title: string;
  kind: WidgetKind;
  config: Record<string, unknown>;
};

/**
 * What was chosen in each part of the form. A list may show another
 * field than the one chosen (`shownChoices`); what was chosen is kept,
 * so that going back to a table or a measure finds it again.
 */
export type WidgetChoice = {
  kind: WidgetKind;
  title: string;
  tableId: string;
  viewId: string;
  /** The field measured. */
  column: string;
  /** The field a histogram counts in bins. */
  binned: string;
  bins: string;
  /** A chart's groups, a pivot table's lines. */
  groupBy: string;
  /** A chart's series, a pivot table's columns. */
  seriesBy: string;
  chartType: ChartStyle;
  fn: string;
  /** The field a figure's last value is the last by. */
  orderBy: string;
  byValue: boolean;
  /** How many categories a chart draws, as typed. */
  shown: string;
  sideBySide: boolean;
  period: string;
  columnsPeriod: string;
};

/**
 * The form opened on a widget, or on a new one of the table given. A
 * chart's groups and series are a pivot table's lines and columns: a
 * widget turned from one into the other keeps them.
 */
export function choiceOf(
  initial: WidgetDraft | null,
  firstTableId: string,
): WidgetChoice {
  const config = initial?.config ?? {};
  const style = configString(config, "chartType");
  return {
    kind: initial?.kind ?? "metric",
    title: initial?.title ?? "",
    tableId: configString(config, "tableId") || firstTableId,
    viewId: configString(config, "viewId"),
    column: configString(config, "column"),
    binned: configString(config, "column"),
    bins:
      typeof config.bins === "number"
        ? String(config.bins)
        : String(DEFAULT_HISTOGRAM_BINS),
    groupBy: configString(config, "groupBy") || configString(config, "rowsBy"),
    seriesBy:
      configString(config, "seriesBy") || configString(config, "columnsBy"),
    chartType: isChartStyle(style) ? style : "bar",
    fn: configString(config, "fn") || "count_all",
    orderBy: configString(config, "orderBy"),
    byValue: config.order === "value",
    shown: typeof config.limit === "number" ? String(config.limit) : "",
    sideBySide: config.sideBySide === true,
    period:
      configString(config, "period") ||
      configString(config, "rowsPeriod") ||
      "day",
    columnsPeriod: configString(config, "columnsPeriod") || "day",
  };
}

/** Field types a chart groups by before any other. */
const GROUPED_FIRST = new Set([
  "single_select",
  "multi_select",
  "user",
  "boolean",
  "text",
]);

/** What each list of the form shows, from what was chosen and the table. */
export function shownChoices(
  choice: WidgetChoice,
  columns: readonly CatalogColumn[],
  views: ReadonlyArray<{ id: string }>,
) {
  const measure = measureShown(choice.kind, choice.fn);
  const measurable = measurableFields(columns, measure);
  const ordering = orderingFields(columns);
  // What a histogram bins: a field that reads as a number. A duration is
  // left out: its bounds would be read as seconds.
  const binnable = columns.filter(
    (item) => item.kind === "number" && item.fieldType !== "duration",
  );
  const groupFields = groupChoices(columns, choice.groupBy);
  const grouped = fieldShown(
    [
      ...columns.filter(
        (column) => GROUPED_FIRST.has(column.fieldType) && canGroupBy(column),
      ),
      ...groupFields,
    ],
    choice.groupBy,
  );
  const seriesFields = groupChoices(columns, choice.seriesBy).filter(
    (item) => item.name !== grouped,
  );
  const series = fieldKept(seriesFields, choice.seriesBy);
  // A field saved before the server refused it stays shown, and is changed
  // before the chart is saved again: it could not be drawn.
  const groupsBy = (name: string) =>
    columns.some((item) => item.name === name && canGroupBy(item));
  const typeOf = (name: string) =>
    columns.find((item) => item.name === name)?.fieldType;
  // Shares are each of the whole, largest first: nothing to choose there.
  const ordered =
    choice.chartType !== "pie" && choice.chartType !== "histogram";
  return {
    measure,
    measurable,
    measured: fieldShown(measurable, choice.column),
    /** A last value is the last by a field that puts the rows in order. */
    byLast: choice.kind === "metric" && measure === "last",
    ordering,
    orderedBy: fieldShown(ordering, choice.orderBy),
    binnable,
    binField: fieldShown(binnable, choice.binned),
    groupFields,
    grouped,
    seriesFields,
    series,
    chartGroups: groupsBy(grouped) && (!series || groupsBy(series)),
    /** A measure that reads a field, on a table that has none it can read. */
    nothingToMeasure: measure !== "count_all" && measurable.length === 0,
    /** Dates are grouped by day, or by more: a week, a month, a year. */
    dated: groupsDates(typeOf(grouped)),
    seriesDated: groupsDates(typeOf(series)),
    ordered,
    /** Series that add up stand one on another, or side by side. */
    stackable: ordered && Boolean(series) && measureAddsUp(measure),
    embedded: embeddedViewId(views, choice.viewId),
  };
}

export type WidgetShown = ReturnType<typeof shownChoices>;

/** Whether the widget can be saved as its lists show it. */
export function widgetSavable(
  choice: WidgetChoice,
  shown: WidgetShown,
): boolean {
  if (!choice.title.trim()) return false;
  if (choice.kind === "view_embed") return true;
  if (choice.kind === "chart" && choice.chartType === "histogram") {
    return shown.binnable.length > 0;
  }
  if (shown.nothingToMeasure) return false;
  if (shown.byLast && shown.ordering.length === 0) return false;
  return choice.kind === "metric" || shown.chartGroups;
}

/** The settings a widget is saved with, as its lists show them. */
export function widgetConfig(
  choice: WidgetChoice,
  shown: WidgetShown,
  columns: readonly CatalogColumn[],
): Record<string, unknown> {
  const { tableId, viewId, period } = choice;
  const view = viewId ? { viewId } : {};
  // Counting rows needs no field; any other measure reads one.
  const measured =
    shown.measure === "count_all" ? {} : { column: shown.measured };
  switch (choice.kind) {
    case "metric":
      return {
        tableId,
        // A figure names a field even when it counts rows.
        column: shown.measured || fieldShown(columns, choice.column),
        fn: shown.measure,
        ...(shown.byLast ? { orderBy: shown.orderedBy } : {}),
        ...view,
      };
    case "chart": {
      if (choice.chartType === "histogram") {
        return {
          tableId,
          chartType: choice.chartType,
          column: shown.binField,
          bins: Number(choice.bins),
          ...view,
        };
      }
      const limit = categoriesAsked(choice.shown, MAX_CHART_CATEGORIES);
      return {
        tableId,
        groupBy: shown.grouped,
        chartType: choice.chartType,
        fn: shown.measure,
        ...measured,
        ...(shown.series ? { seriesBy: shown.series } : {}),
        ...(shown.dated && period !== "day" ? { period } : {}),
        ...(shown.ordered && choice.byValue ? { order: "value" } : {}),
        ...(shown.ordered && limit !== null ? { limit } : {}),
        ...(shown.stackable && choice.sideBySide ? { sideBySide: true } : {}),
        ...view,
      };
    }
    case "pivot":
      return {
        tableId,
        rowsBy: shown.grouped,
        ...(shown.dated && period !== "day" ? { rowsPeriod: period } : {}),
        ...(shown.series ? { columnsBy: shown.series } : {}),
        ...(shown.series && shown.seriesDated && choice.columnsPeriod !== "day"
          ? { columnsPeriod: choice.columnsPeriod }
          : {}),
        fn: shown.measure,
        ...measured,
        ...view,
      };
    case "view_embed":
      return { tableId, viewId: shown.embedded };
  }
}
