import { describe, expect, it } from "vitest";
import { announcementShown, orderNotices } from "./notices-model";

describe("the notices' zone", () => {
  it("puts acting as someone first, and the announcement last", () => {
    const kinds = orderNotices([
      { kind: "announcement" as const },
      { kind: "connection" as const },
      { kind: "acting" as const },
      { kind: "maintenance" as const },
    ]).map((notice) => notice.kind);
    expect(kinds).toEqual([
      "acting",
      "maintenance",
      "connection",
      "announcement",
    ]);
    expect(orderNotices([])).toEqual([]);
  });

  it("shows an announcement until its reader dismisses that text", () => {
    expect(announcementShown("Upgrade tonight at ten", null)).toBe(true);
    expect(
      announcementShown("Upgrade tonight at ten", "Upgrade tonight at ten"),
    ).toBe(false);
    // A new text shows again, whatever was dismissed before.
    expect(
      announcementShown("Upgrade tomorrow at ten", "Upgrade tonight at ten"),
    ).toBe(true);
  });

  it("never shows an empty announcement", () => {
    expect(announcementShown(null, null)).toBe(false);
    expect(announcementShown(undefined, null)).toBe(false);
    expect(announcementShown("  ", null)).toBe(false);
  });
});
