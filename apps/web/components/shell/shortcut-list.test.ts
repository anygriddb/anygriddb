import { describe, expect, it } from "vitest";
import { shortcutKeys, type ShortcutGroup } from "./shortcut-list";

const groups: ShortcutGroup[] = [
  { title: "Everywhere", items: [{ id: "help", keys: ["?"], label: "Help" }] },
  {
    title: "Grid",
    items: [
      { keys: ["Tab"], label: "Next cell" },
      {
        id: "undo",
        keys: ["Ctrl", "Z"],
        label: "Undo (Ctrl Shift Z: redo)",
        also: { id: "redo", keys: ["Ctrl", "Shift", "Z"] },
      },
    ],
  },
];

describe("shortcutKeys", () => {
  it("finds a command's keys in the list the help draws", () => {
    expect(shortcutKeys(groups, "undo")).toEqual(["Ctrl", "Z"]);
    expect(shortcutKeys(groups, "help")).toEqual(["?"]);
  });

  it("finds a second shortcut a line names in its words", () => {
    expect(shortcutKeys(groups, "redo")).toEqual(["Ctrl", "Shift", "Z"]);
  });

  it("has none for a command the list does not hold", () => {
    expect(shortcutKeys(groups.slice(1, 1), "redo")).toBeUndefined();
    expect(shortcutKeys(groups, "palette")).toBeUndefined();
  });
});
