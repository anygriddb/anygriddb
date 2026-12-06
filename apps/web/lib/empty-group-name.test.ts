import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The rows that hold nothing in a grouped field form one group, and every
// view names it alike: a board's column, a grouped grid, cards, a chart's
// key and a printed group all say "No value".
const CATALOG = readFileSync(
  fileURLToPath(new URL("../locales/en/messages.po", import.meta.url)),
  "utf8",
);

describe("the empty group's name", () => {
  it("is one message, No value", () => {
    expect(CATALOG).toContain('msgid "No value"');
  });

  it("has no second name", () => {
    expect(CATALOG).not.toMatch(/^msgid "\(empty\)"$/m);
    expect(CATALOG).not.toMatch(/^msgid "\(no value\)"$/im);
  });
});
