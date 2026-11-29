/**
 * A pivot table on a dashboard, against a real database: lines by a
 * single select in the order of its options, columns by the month of a
 * date, a sum of exact amounts in each cell, and the totals the engine
 * computes over the rows themselves: a line's mean is no mean of its
 * cells, and a column left out still counts in its line. A view's filter
 * keeps to its rows, and whoever may read the table reads the pivot.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import { withAudit } from "../data/audit-context.js";
import { bindRole } from "../data/members.js";
import type { Env } from "../env.js";
import { createTestDatabase } from "../test-database.js";
import {
  browserFactory,
  enrollTotp,
  errorCode,
  signUpProved,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const PASSWORD = "correct horse battery staple";

describe("a pivot table on a dashboard", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  const env = {
    AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
    PUBLIC_URL: "https://grid.example.org",
  } as unknown as Env;
  const hub = {
    closeUser: () => 0,
    closeAllBut: () => 0,
    closeSession: () => 0,
  };
  const browser = browserFactory({ db: () => db, env, hub });
  const owner = browser();
  const viewer = browser();
  let baseId = "";
  let tableId = "";
  let dashboardId = "";

  /** A pivot made of `config`, and what a reader of it is given. */
  const pivot = async (
    config: Record<string, unknown>,
    reader = owner,
  ): Promise<Record<string, unknown>> => {
    const widget = await owner.call().dashboards.upsertWidget({
      dashboardId,
      title: "Sales",
      kind: "pivot",
      config: { tableId, ...config },
    });
    return reader
      .call()
      .dashboards.widgetData({ dashboardId, widgetId: widget.id });
  };

  beforeAll(async () => {
    const created = await createTestDatabase("pivot");
    db = created.db;
    close = created.close;
    await owner.signUpFirst({
      email: `owner-${suffix}@example.org`,
      displayName: "Olive Owner",
      password: PASSWORD,
    });
    await enrollTotp(owner);
    const ownerId = (
      await db
        .selectFrom("users")
        .select("id")
        .where("email", "=", `owner-${suffix}@example.org`)
        .executeTakeFirstOrThrow()
    ).id;
    const viewerId = await signUpProved(viewer, db, {
      email: `viewer-${suffix}@example.org`,
      displayName: "Vera Viewer",
      password: PASSWORD,
    });
    baseId = (await owner.call().catalog.createBase({ name: "Shop" })).id;
    await withAudit(db, { userId: ownerId, source: "web" }, (tx) =>
      bindRole(tx, viewerId, "viewer", baseId),
    );
    tableId = (
      await owner.call().catalog.createTable({
        baseId,
        name: "Orders",
        columns: [
          { name: "title", label: "Title", fieldType: "text" },
          {
            name: "region",
            label: "Region",
            fieldType: "single_select",
            // Not in the alphabet's order: the table keeps the options'.
            config: {
              options: [
                { name: "South", color: "gray" },
                { name: "North", color: "gray" },
              ],
            },
          },
          { name: "day", label: "Day", fieldType: "date" },
          { name: "amount", label: "Amount", fieldType: "number" },
        ],
      })
    ).id;
    const order = (
      region: string | null,
      day: string | null,
      amount: string,
    ) => ({
      title: `${region ?? "?"} ${day ?? "?"}`,
      ...(region ? { region } : {}),
      ...(day ? { day } : {}),
      amount,
    });
    await owner.call().rows.insertMany({
      tableId,
      rows: [
        order("North", "2026-01-05", "10.10"),
        order("North", "2026-01-20", "0.20"),
        order("North", "2026-02-03", "30"),
        order("South", "2026-02-14", "5.55"),
        order("South", null, "1"),
        order(null, "2026-01-31", "2"),
      ],
    });
    dashboardId = (
      await owner.call().dashboards.create({ baseId, name: "Sales" })
    ).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("sums each line's rows by month, with the engine's totals", async () => {
    const read = await pivot({
      rowsBy: "region",
      columnsBy: "day",
      columnsPeriod: "month",
      column: "amount",
      fn: "sum",
    });
    expect(read).toEqual({
      kind: "pivot",
      fn: "sum",
      keyTypes: { row: "single_select", column: "date" },
      periods: { row: null, column: "month" },
      // The options' order, then the rows without a region.
      rows: ["South", "North", null],
      // A month named by its first day; the rows without a day last.
      columns: ["2026-01-01", "2026-02-01", null],
      // Exact amounts stay exact: 10.10 and 0.20 make 10.30, 30 stays 30.
      cells: [
        [null, "5.55", "1"],
        ["10.30", "30", null],
        ["2", null, null],
      ],
      rowTotals: ["6.55", "40.30", "2"],
      columnTotals: ["12.30", "35.55", "1"],
      total: "48.85",
      omitted: { rows: 0, columns: 0, more: false },
    });
  });

  it("computes a line's mean over its rows, not over its cells", async () => {
    const read = await pivot({
      rowsBy: "region",
      columnsBy: "day",
      columnsPeriod: "month",
      column: "amount",
      fn: "avg",
    });
    // North: January's mean is 5.15, February's 30; its rows' is 13.43…,
    // not the 17.575 the mean of those two would make.
    const rows = read.rows as Array<string | null>;
    const north = rows.indexOf("North");
    const totals = (read.rowTotals as unknown[]).map(Number);
    expect(totals[north]).toBeCloseTo(40.3 / 3, 10);
    expect(Number(read.total)).toBeCloseTo(48.85 / 6, 10);
  });

  it("counts the rows of each line alone, and keeps to its view's rows", async () => {
    expect(await pivot({ rowsBy: "region" })).toMatchObject({
      keyTypes: { row: "single_select", column: null },
      periods: { row: null, column: null },
      rows: ["South", "North", null],
      columns: [],
      cells: [[], [], []],
      rowTotals: [2, 3, 1],
      columnTotals: [],
      total: 6,
    });
    const view = await owner.call().catalog.createView({
      tableId,
      name: "Large",
      viewType: "grid",
      config: {
        filter: {
          conjunction: "and",
          conditions: [{ column: "amount", op: "gte", value: 5 }],
        },
      },
    });
    expect(
      await pivot({ rowsBy: "region", viewId: view.id }, viewer),
    ).toMatchObject({
      rows: ["South", "North"],
      rowTotals: [1, 2],
      total: 3,
    });
  });

  it("shows every line and the first fifty columns of a field of many values", async () => {
    const wide = (
      await owner.call().catalog.createTable({
        baseId,
        name: "Tickets",
        columns: [
          { name: "code", label: "Code", fieldType: "text" },
          { name: "team", label: "Team", fieldType: "text" },
        ],
      })
    ).id;
    await owner.call().rows.insertMany({
      tableId: wide,
      rows: Array.from({ length: 60 }, (_, index) => ({
        code: `T${String(index + 1).padStart(2, "0")}`,
        team: index % 2 === 0 ? "Blue" : "Red",
      })),
    });
    const read = await pivot({
      tableId: wide,
      rowsBy: "team",
      columnsBy: "code",
    });
    expect(read.rows).toEqual(["Blue", "Red"]);
    expect(read.columns).toHaveLength(50);
    expect((read.columns as string[]).slice(0, 2)).toEqual(["T01", "T02"]);
    expect(read.cells).toEqual([
      Array.from({ length: 50 }, (_, index) => (index % 2 === 0 ? 1 : null)),
      Array.from({ length: 50 }, (_, index) => (index % 2 === 0 ? null : 1)),
    ]);
    // Each line's total counts the columns left out.
    expect(read.rowTotals).toEqual([30, 30]);
    expect(read.total).toBe(60);
    expect(read.omitted).toEqual({ rows: 0, columns: 10, more: false });
  });

  it("refuses a pivot whose columns are its lines, or a measure of no field", async () => {
    const save = (config: Record<string, unknown>) => errorCode(pivot(config));
    expect(await save({ rowsBy: "region", columnsBy: "region" })).toBe(
      "BAD_REQUEST",
    );
    expect(await save({ rowsBy: "region", fn: "sum" })).toBe("BAD_REQUEST");
    expect(await save({ rowsBy: "region", columnsPeriod: "month" })).toBe(
      "BAD_REQUEST",
    );
    // Read where the rows live: a text has no sum, a field gone no lines.
    expect(await save({ rowsBy: "region", column: "title", fn: "sum" })).toBe(
      "invalid_aggregate",
    );
    expect(await save({ rowsBy: "nowhere" })).toBe("unknown_column");
  });
});
