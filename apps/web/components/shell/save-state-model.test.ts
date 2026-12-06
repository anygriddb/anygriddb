import { describe, expect, it } from "vitest";
import { markOf, type SaveMark } from "./save-state-model";

const saved: SaveMark = {
  key: "banner",
  status: "saved",
  at: new Date("2026-03-02T09:30:00Z"),
  refusal: null,
};

describe("where a settings page says it saved", () => {
  it("says it beside the controls that asked", () => {
    expect(markOf(saved, "banner")).toBe(saved);
  });

  it("says nothing beside the others, nor before any save", () => {
    expect(markOf(saved, "locale")).toBeNull();
    expect(markOf(null, "banner")).toBeNull();
  });
});
