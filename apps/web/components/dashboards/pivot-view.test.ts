import { describe, expect, it } from "vitest";
import { figureOrder } from "./pivot-view";

describe("a pivot table's figures in order", () => {
  it("orders exact decimals and numbers as numbers", () => {
    expect(figureOrder("1200.50")).toBe(1200.5);
    expect(figureOrder("-2.5")).toBe(-2.5);
    expect(figureOrder(34)).toBe(34);
    // A date, the earliest of a column, as a text that sorts as one.
    expect(figureOrder("2026-01-09")).toBe("2026-01-09");
  });

  it("leaves a cell no row fell in empty, last either way", () => {
    expect(figureOrder(null)).toBeNull();
    expect(figureOrder(undefined)).toBeNull();
    expect(figureOrder({ label: "x" })).toBeNull();
  });
});
