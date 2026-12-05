import { beforeEach, describe, expect, it, vi } from "vitest";

function memoryStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

describe("product tour", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("exports a flag on ag_product_tour", async () => {
    const storage = memoryStorage();
    const { productTourDone, finishProductTour } =
      await import("./product-tour");
    expect(productTourDone(storage)).toBe(false);
    finishProductTour(storage);
    expect(productTourDone(storage)).toBe(true);
    expect(storage.getItem("ag_product_tour")).toBe("done");
  });
});
