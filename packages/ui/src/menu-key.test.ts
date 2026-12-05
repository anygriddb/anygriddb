import { describe, expect, it } from "vitest";
import { asksForMenu } from "./menu-key";

const press = (
  key: string,
  modifiers: Partial<
    Record<"shiftKey" | "altKey" | "ctrlKey" | "metaKey", boolean>
  > = {},
) => ({
  key,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...modifiers,
});

describe("the key that asks for an element's menu", () => {
  it("is Shift+F10", () => {
    expect(asksForMenu(press("F10", { shiftKey: true }))).toBe(true);
  });

  it("is not F10 alone, another key, or Shift+F10 with another modifier", () => {
    expect(asksForMenu(press("F10"))).toBe(false);
    expect(asksForMenu(press("F9", { shiftKey: true }))).toBe(false);
    for (const other of ["altKey", "ctrlKey", "metaKey"] as const) {
      expect(asksForMenu(press("F10", { shiftKey: true, [other]: true }))).toBe(
        false,
      );
    }
  });
});
