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
  return import("./browser-flag");
}

describe("browser flag", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("stays unset until set, then stays set in this browser", async () => {
    const storage = memoryStorage();
    const { browserFlag } = await load();
    const flag = browserFlag("ag_test_flag", "on");
    expect(flag.isSet(storage)).toBe(false);
    flag.set(storage);
    expect(flag.isSet(storage)).toBe(true);
    vi.resetModules();
    expect(
      (await load()).browserFlag("ag_test_flag", "on").isSet(storage),
    ).toBe(true);
  });

  it("sets for the page alone where storage is blocked", async () => {
    const { browserFlag } = await load();
    const flag = browserFlag("ag_test_flag", "on");
    expect(flag.isSet(blocked)).toBe(false);
    expect(() => flag.set(blocked)).not.toThrow();
    expect(flag.isSet(blocked)).toBe(true);
    vi.resetModules();
    expect(
      (await load()).browserFlag("ag_test_flag", "on").isSet(blocked),
    ).toBe(false);
  });

  it("stays unset for a value it does not know", async () => {
    const storage = memoryStorage();
    storage.setItem("ag_test_flag", "something else");
    expect(
      (await load()).browserFlag("ag_test_flag", "on").isSet(storage),
    ).toBe(false);
  });
});
