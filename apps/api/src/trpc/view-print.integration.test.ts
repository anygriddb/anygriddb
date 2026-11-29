/**
 * A view printed (ADR 0153), through the real router on a migrated
 * database: its rows whole, in the order of its groups and its sort, the
 * totals of its footer over them, what the page holds in the place of what
 * is stored, nothing of a field hidden from its reader, and a line on the
 * change trail; a view past what one print holds is refused whole.
 */
import { MAX_PRINT_ROWS } from "@anygriddb/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEngine } from "../data/engine.js";
import { narrowOn } from "../data/rules.test-helpers.js";
import { readViewPrint } from "../data/view-print.js";
import { ReadBudget, ReadMemory } from "../read-budget.js";
import { baseWorld, type BaseWorld } from "./base-world.test-helpers.js";
import { errorCode } from "./caller.test-helpers.js";

/** What no reader under the rule may find in a print. */
const FIELD = "salary";
const THRESHOLD = "91234";

describe("a view printed", () => {
  let world: BaseWorld;
  let tableId = "";
  let viewId = "";

  const exportsOf = async () =>
    (
      await world.db
        .selectFrom("auditEvents")
        .select(["newValue", "userId"])
        .where("action", "=", "export")
        .where("tableId", "=", tableId)
        .orderBy("id")
        .execute()
    ).map((event) => ({ ...(event.newValue as object), by: event.userId }));

  beforeAll(async () => {
    world = await baseWorld("view_print", "Pay");
    const owner = world.owner.call();
    tableId = (
      await owner.catalog.createTable({
        baseId: world.baseId,
        name: "People",
        columns: [
          { name: "team", label: "Team", fieldType: "text" },
          { name: "title", label: "Title", fieldType: "text" },
          { name: FIELD, label: "Salary", fieldType: "number" },
        ],
      })
    ).id;
    await owner.rows.insertMany({
      tableId,
      rows: [
        { team: "South", title: "Ana", [FIELD]: 30 },
        { team: "North", title: "Bo", [FIELD]: 99_000 },
        { team: "North", title: "Cy", [FIELD]: 20 },
        { team: "North", title: "Di", [FIELD]: 95_000 },
      ],
    });
    viewId = (
      await owner.catalog.createView({
        tableId,
        name: "By team",
        viewType: "grid",
      })
    ).id;
    await owner.catalog.updateView({
      viewId,
      patch: {
        groupBy: [{ column: "team", direction: "asc" }],
        sort: [{ column: "title", direction: "desc" }],
        fieldOrder: ["title", "team", FIELD],
        hiddenFields: ["notes", "status"],
        aggregations: { [FIELD]: "sum" },
      },
    });
  }, 180_000);

  afterAll(async () => {
    await world.close();
  });

  it("prints its rows whole, in its groups' and its sort's order, with its footer's totals, kept on the trail", async () => {
    const printed = await world.owner.call().rows.print({ tableId, viewId });
    expect(printed.fields).toEqual(["title", "team", FIELD]);
    expect(printed.groupBy).toEqual([{ column: "team", direction: "asc" }]);
    // Where each group starts, as the grid places its headers.
    expect(printed.groups).toEqual([
      { keys: ["North"], depth: 1, count: 3, start: 0 },
      { keys: ["South"], depth: 1, count: 1, start: 3 },
    ]);
    expect(printed.rows.map((row) => row.title)).toEqual([
      "Di",
      "Cy",
      "Bo",
      "Ana",
    ]);
    expect(printed.totals).toHaveLength(1);
    expect(Number(printed.totals[0]?.value)).toBe(194_050);
    expect(printed.sort).toEqual([{ column: "title", direction: "desc" }]);
    expect(printed.filter).toBeNull();
    expect(await exportsOf()).toEqual([
      {
        kind: "print",
        format: "print",
        rows: 4,
        viewId,
        by: world.ownerId,
      },
    ]);
  });

  it("counts what it holds against the request's share of memory", async () => {
    const { engine } = await loadEngine(world.db, tableId, () => true);
    const small = new ReadBudget(new ReadMemory(1 << 20), 64);
    await expect(
      readViewPrint(world.db, engine, world.ownerId, { viewId }, small),
    ).rejects.toMatchObject({ code: "page_too_large" });
  });

  it("follows what the page holds in the place of what is stored, and says what it read", async () => {
    const filter = {
      conjunction: "and" as const,
      conditions: [{ column: "team", op: "is" as const, value: "North" }],
    };
    const printed = await world.owner.call().rows.print({
      tableId,
      viewId,
      search: "y",
      settings: {
        rows: { filter, sort: [{ column: "title", direction: "asc" }] },
        // The page sends every setting of its layout: one it leaves out is
        // one it does not hold.
        layout: {
          fieldOrder: ["title", "team", FIELD],
          hiddenFields: ["notes", "status", FIELD],
        },
      },
    });
    expect(printed.fields).toEqual(["title", "team"]);
    expect(printed.totals).toEqual([]);
    // The page holds no group: its rows are in its own order alone.
    expect(printed.groupBy).toEqual([]);
    expect(printed.rows.map((row) => row.title)).toEqual(["Cy"]);
    expect(printed.filter).toEqual(filter);
    expect(printed.search).toBe("y");
  });

  it("prints nothing of a field hidden from its reader, and the rows the page shows them", async () => {
    const team = { column: "team", op: "is" as const, value: "South" };
    await world.owner.call().catalog.updateView({
      viewId,
      patch: {
        filter: {
          conjunction: "or",
          conditions: [
            team,
            { column: FIELD, op: "gt", value: Number(THRESHOLD) },
          ],
        },
      },
    });
    const titles = (rows: ReadonlyArray<Record<string, unknown>>) =>
      rows.map((row) => row.title);
    expect(
      titles((await world.owner.call().rows.print({ tableId, viewId })).rows),
    ).toEqual(["Di", "Bo", "Ana"]);
    await narrowOn(world.db, world.ownerId, {
      tableId,
      userId: world.viewerId,
      rowFilter: null,
      // A rule that names fields hides those it does not name.
      columns: [
        { column: "title", access: "read" },
        { column: "team", access: "read" },
        { column: FIELD, access: "hide" },
      ],
    });
    // A field hidden from its reader reads empty, in a filter too (ADR
    // 0016): the print holds the rows the grid shows them.
    const viewer = world.viewer.call();
    const printed = await viewer.rows.print({ tableId, viewId });
    const shown = await viewer.rows.read({ tableId, viewId, limit: 100 });
    expect(titles(printed.rows)).toEqual(["Ana"]);
    expect(titles(printed.rows)).toEqual(titles(shown.rows));
    expect(printed.fields).toEqual(["title", "team"]);
    expect(printed.filter).toEqual({ conjunction: "or", conditions: [team] });
    const said = JSON.stringify(printed);
    expect(said).not.toContain(FIELD);
    expect(said).not.toContain(THRESHOLD);
    expect((await exportsOf()).at(-1)).toMatchObject({
      kind: "print",
      rows: 1,
      by: world.viewerId,
    });
  });

  it("refuses a view past what one print holds, and keeps no print of it", async () => {
    const owner = world.owner.call();
    const bulk = (
      await owner.catalog.createTable({
        baseId: world.baseId,
        name: "Bulk",
        columns: [{ name: "ref", label: "Ref", fieldType: "text" }],
      })
    ).id;
    for (let made = 0; made <= MAX_PRINT_ROWS; made += 500) {
      await owner.rows.insertMany({
        tableId: bulk,
        rows: Array.from(
          { length: Math.min(500, MAX_PRINT_ROWS + 1 - made) },
          (_, index) => ({ ref: `r${String(made + index)}` }),
        ),
      });
    }
    expect(await errorCode(owner.rows.print({ tableId: bulk }))).toBe(
      "print_too_large",
    );
    const kept = await world.db
      .selectFrom("auditEvents")
      .select("id")
      .where("action", "=", "export")
      .where("tableId", "=", bulk)
      .execute();
    expect(kept).toEqual([]);
    // One row fewer and it prints.
    const { rows } = await owner.rows.read({ tableId: bulk, limit: 1 });
    await owner.rows.deleteMany({ tableId: bulk, rowIds: [rows[0]?.id ?? ""] });
    expect((await owner.rows.print({ tableId: bulk })).rows).toHaveLength(
      MAX_PRINT_ROWS,
    );
  }, 180_000);
});
