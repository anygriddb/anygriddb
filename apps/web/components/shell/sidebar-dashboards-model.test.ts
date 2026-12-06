import { describe, expect, it } from "vitest";
import { showsDashboards } from "./sidebar-dashboards-model";

describe("showsDashboards", () => {
  it("draws the line under the base on screen that has some or may make one", () => {
    expect(showsDashboards({ current: true, manage: false, count: 2 })).toBe(
      true,
    );
    expect(showsDashboards({ current: true, manage: true, count: 0 })).toBe(
      true,
    );
  });

  it("leaves it out under another base, or when there is nothing to open nor to make", () => {
    expect(showsDashboards({ current: false, manage: true, count: 3 })).toBe(
      false,
    );
    expect(showsDashboards({ current: true, manage: false, count: 0 })).toBe(
      false,
    );
  });
});
