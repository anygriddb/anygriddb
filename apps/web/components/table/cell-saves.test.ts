import { describe, expect, it } from "vitest";
import { CellSaves } from "./cell-saves";

const cell = (value: string | null) => [
  { rowId: "r1", values: { name: value } },
];

describe("the saves of a cell in flight", () => {
  it("shows nothing back when a save is saved", () => {
    const saves = new CellSaves();
    const settle = saves.begin(cell("one"), cell("before"));
    expect(settle(1)).toEqual([]);
  });

  it("shows what the cell held first when two saves of it fail", () => {
    const saves = new CellSaves();
    const first = saves.begin(cell("one"), cell("before"));
    // The second began over the first's value, which no save wrote.
    const second = saves.begin(cell("two"), cell("one"));
    // The first fails while the second is sent: the second's value stays.
    expect(first(0)).toEqual(cell("two"));
    expect(second(0)).toEqual(cell("before"));
  });

  it("shows what a save sent before wrote when the next one fails", () => {
    const saves = new CellSaves();
    const first = saves.begin(cell("one"), cell("before"));
    const second = saves.begin(cell("two"), cell("one"));
    expect(second(0)).toEqual(cell("one"));
    expect(first(1)).toEqual([]);
  });

  it("starts again from what the page shows once a cell's saves are done", () => {
    const saves = new CellSaves();
    saves.begin(cell("one"), cell("before"))(0);
    const next = saves.begin(cell("two"), cell("shown"));
    expect(next(0)).toEqual(cell("shown"));
  });

  it("shows back only the rows after those saved", () => {
    const saves = new CellSaves();
    const settle = saves.begin(
      [
        { rowId: "r1", values: { name: "a", notes: "x" } },
        { rowId: "r2", values: { name: "b" } },
      ],
      [
        { rowId: "r1", values: { name: null, notes: null } },
        { rowId: "r2", values: { name: "was" } },
      ],
    );
    expect(settle(1)).toEqual([{ rowId: "r2", values: { name: "was" } }]);
  });
});
