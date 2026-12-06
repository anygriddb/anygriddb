import { describe, expect, it } from "vitest";
import { changeShown } from "./change-shown";

describe("changeShown", () => {
  it("shows what a creation made, and what a removal took, alone", () => {
    expect(
      changeShown("created", { before: "", after: "Product launch" }),
    ).toEqual({ after: "Product launch" });
    expect(changeShown("removed", { before: "Sales", after: "" })).toEqual({
      before: "Sales",
    });
  });

  it("shows an edit from its value to the next, an empty one marked", () => {
    expect(changeShown("edited", { before: "", after: "Launch" })).toEqual({
      before: "∅",
      after: "Launch",
    });
    expect(
      changeShown("edited", { before: "a".repeat(300), after: "b" }).before,
    ).toHaveLength(281);
  });
});
