import { describe, expect, it } from "vitest";
import { linkedTitles } from "./history-links";

const NOW = [
  { id: "a", label: "Opening" },
  { id: "c", label: "Closing" },
];

describe("linkedTitles", () => {
  it("writes the rows linked now by their titles, and counts the others", () => {
    expect(linkedTitles(["a", "b"], NOW)).toEqual({
      titles: ["Opening"],
      unlinked: 1,
    });
    expect(linkedTitles("c", NOW)).toEqual({
      titles: ["Closing"],
      unlinked: 0,
    });
    expect(linkedTitles(["b"], [])).toEqual({ titles: [], unlinked: 1 });
  });

  it("leaves a value that is not ids to the field's own writing", () => {
    expect(linkedTitles(null, NOW)).toBeUndefined();
    expect(linkedTitles([1, 2], NOW)).toBeUndefined();
    expect(linkedTitles([{ id: "a", label: "Opening" }], NOW)).toBeUndefined();
  });
});
