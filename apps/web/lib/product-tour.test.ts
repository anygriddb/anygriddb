import { beforeEach, describe, expect, it, vi } from "vitest";

function memoryStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

const blocked = {
  getItem: (): string | null => {
    throw new Error("blocked");
  },
  setItem: (): void => {
    throw new Error("blocked");
  },
};

async function load() {
  return import("./product-tour");
}

describe("product tour", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("runs until finished, then stays done in this browser", async () => {
    const storage = memoryStorage();
    const { productTourDone, finishProductTour } = await load();
    expect(productTourDone(storage)).toBe(false);
    finishProductTour(storage);
    expect(productTourDone(storage)).toBe(true);
    vi.resetModules();
    expect((await load()).productTourDone(storage)).toBe(true);
  });

  it("runs where storage is blocked, and finishes for the page alone", async () => {
    const { productTourDone, finishProductTour } = await load();
    expect(productTourDone(blocked)).toBe(false);
    expect(() => finishProductTour(blocked)).not.toThrow();
    expect(productTourDone(blocked)).toBe(true);
    vi.resetModules();
    expect((await load()).productTourDone(blocked)).toBe(false);
  });

  it("runs again for a value it does not know", async () => {
    const storage = memoryStorage();
    storage.setItem("ag_product_tour", "something else");
    expect((await load()).productTourDone(storage)).toBe(false);
  });
});
