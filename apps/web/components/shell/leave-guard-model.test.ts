import { describe, expect, it } from "vitest";
import { leavesPage } from "./leave-guard-model";

describe("leavesPage", () => {
  it("lets a page move between its own steps", () => {
    expect(leavesPage("/b/1/t/2/import", "/b/1/t/2/import")).toBe(false);
    expect(leavesPage("/b/1/t/2/import/", "/b/1/t/2/import")).toBe(false);
  });

  it("says that another address leaves the page", () => {
    expect(leavesPage("/b/1/t/2/automations/a", "/b/1/t/2/automations/b")).toBe(
      true,
    );
    expect(leavesPage("/b/1/t/2/circuit", "/b/1/t/2")).toBe(true);
  });
});
