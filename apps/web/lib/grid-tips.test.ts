import { beforeEach, describe, expect, it, vi } from "vitest";

function memoryStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

describe("grid tips", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("exports a flag on ag_grid_tips", async () => {
    const storage = memoryStorage();
    const { gridTipsHidden, hideGridTips } = await import("./grid-tips");
    expect(gridTipsHidden(storage)).toBe(false);
    hideGridTips(storage);
    expect(gridTipsHidden(storage)).toBe(true);
    expect(storage.getItem("ag_grid_tips")).toBe("hidden");
  });
});
