import { DEFAULT_HISTOGRAM_BINS, MAX_CHART_CATEGORIES } from "@anygriddb/core";
import { describe, expect, it } from "vitest";
import type { CatalogColumn } from "../../lib/types";
import {
  choiceOf,
  shownChoices,
  widgetConfig,
  widgetSavable,
  type WidgetChoice,
} from "./widget-form-model";

const of = (
  name: string,
  kind: string,
  fieldType: string,
  patch: Record<string, unknown> = {},
) =>
  ({
    name,
    label: name.toUpperCase(),
    kind,
    fieldType,
    config: {},
    ...patch,
  }) as unknown as CatalogColumn;

const COLUMNS = [
  of("name", "text", "text"),
  of("amount", "number", "number"),
  of("took", "number", "duration"),
  of("stage", "select", "single_select"),
  of("due", "date", "date"),
];
const VIEWS = [{ id: "grid" }, { id: "kanban" }];

/** A new widget on the table, then what was chosen. */
function chose(change: Partial<WidgetChoice>): WidgetChoice {
  return { ...choiceOf(null, "t1"), title: "Figure", ...change };
}

function saved(change: Partial<WidgetChoice>, columns = COLUMNS) {
  const choice = chose(change);
  return widgetConfig(choice, shownChoices(choice, columns, VIEWS), columns);
}

describe("the form opened on a widget", () => {
  it("starts a new one on the first table, counting rows", () => {
    expect(choiceOf(null, "t1")).toMatchObject({
      kind: "metric",
      title: "",
      tableId: "t1",
      fn: "count_all",
      chartType: "bar",
      bins: String(DEFAULT_HISTOGRAM_BINS),
      period: "day",
      columnsPeriod: "day",
    });
  });

  it("finds a pivot table's lines and columns as a chart's groups and series", () => {
    const choice = choiceOf(
      {
        title: "By stage",
        kind: "pivot",
        config: {
          tableId: "t2",
          rowsBy: "due",
          rowsPeriod: "month",
          columnsBy: "stage",
          fn: "sum",
          column: "amount",
          chartType: "radar",
          limit: 5,
        },
      },
      "t1",
    );
    expect(choice).toMatchObject({
      kind: "pivot",
      tableId: "t2",
      groupBy: "due",
      seriesBy: "stage",
      period: "month",
      column: "amount",
      binned: "amount",
      // A style the form does not draw falls back to columns.
      chartType: "bar",
      shown: "5",
    });
  });
});

describe("the settings a widget is saved with", () => {
  it("names a field for a figure that counts rows, and keeps its view", () => {
    expect(saved({ viewId: "kanban" })).toEqual({
      tableId: "t1",
      column: "name",
      fn: "count_all",
      viewId: "kanban",
    });
  });

  it("takes a figure's last value by a date first, then a number", () => {
    expect(saved({ fn: "last", column: "amount" })).toEqual({
      tableId: "t1",
      column: "amount",
      fn: "last",
      orderBy: "due",
    });
  });

  it("saves a chart as its lists show it", () => {
    expect(
      saved({
        kind: "chart",
        fn: "sum",
        column: "name",
        groupBy: "due",
        period: "month",
        seriesBy: "stage",
        byValue: true,
        shown: "500",
        sideBySide: true,
      }),
    ).toEqual({
      tableId: "t1",
      groupBy: "due",
      chartType: "bar",
      fn: "sum",
      // A sum reads a number: the list shows the first, not the text chosen.
      column: "amount",
      seriesBy: "stage",
      period: "month",
      order: "value",
      limit: MAX_CHART_CATEGORIES,
      sideBySide: true,
    });
  });

  it("leaves out what a chart's style or measure does not take", () => {
    expect(
      saved({
        kind: "chart",
        chartType: "pie",
        groupBy: "stage",
        seriesBy: "stage",
        period: "month",
        byValue: true,
        shown: "3",
        sideBySide: true,
      }),
    ).toEqual({
      tableId: "t1",
      groupBy: "stage",
      chartType: "pie",
      fn: "count_all",
    });
    // A last value is a figure's alone: a chart turned from one counts.
    expect(saved({ kind: "chart", fn: "last", groupBy: "stage" })).toEqual({
      tableId: "t1",
      groupBy: "stage",
      chartType: "bar",
      fn: "count_all",
    });
  });

  it("bins a number for a histogram, never a duration", () => {
    expect(
      saved({
        kind: "chart",
        chartType: "histogram",
        binned: "took",
        bins: "7",
      }),
    ).toEqual({
      tableId: "t1",
      chartType: "histogram",
      column: "amount",
      bins: 7,
    });
  });

  it("saves a pivot table's lines, its columns, and their periods", () => {
    expect(
      saved({
        kind: "pivot",
        fn: "avg",
        column: "amount",
        groupBy: "stage",
        seriesBy: "due",
        period: "week",
        columnsPeriod: "year",
      }),
    ).toEqual({
      tableId: "t1",
      rowsBy: "stage",
      columnsBy: "due",
      columnsPeriod: "year",
      fn: "avg",
      column: "amount",
    });
  });

  it("embeds the view the list shows: the first while none is chosen", () => {
    expect(saved({ kind: "view_embed" })).toEqual({
      tableId: "t1",
      viewId: "grid",
    });
  });
});

describe("whether the widget can be saved", () => {
  const savable = (change: Partial<WidgetChoice>, columns = COLUMNS) => {
    const choice = chose(change);
    return widgetSavable(choice, shownChoices(choice, columns, VIEWS));
  };

  it("saves what its lists can show", () => {
    expect(savable({})).toBe(true);
    expect(savable({ kind: "chart", groupBy: "stage" })).toBe(true);
    expect(savable({ kind: "view_embed" }, [])).toBe(true);
  });

  it("refuses a widget without a title, or that its table cannot draw", () => {
    expect(savable({ title: "  " })).toBe(false);
    const words = [of("name", "text", "text")];
    // Nothing to add up, to put in order, to bin, or to group by.
    expect(savable({ fn: "sum" }, words)).toBe(false);
    expect(savable({ fn: "last" }, words)).toBe(false);
    expect(savable({ kind: "chart", chartType: "histogram" }, words)).toBe(
      false,
    );
    const unsorted = [of("name", "text", "text", { noCompare: true })];
    expect(savable({ kind: "pivot" }, unsorted)).toBe(false);
  });
});
