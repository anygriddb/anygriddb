import { describe, expect, it } from "vitest";
import { stepShown } from "./steps-model";

const STEPS = ["file", "fields", "preview", "result"] as const;

describe("stepShown", () => {
  it("shows the step asked when it can be reached", () => {
    expect(stepShown(STEPS, "preview", () => true)).toBe("preview");
    expect(stepShown(STEPS, undefined, () => true)).toBe("file");
  });

  it("falls back to the last step reachable before the one asked", () => {
    const read = new Set(["file", "fields"]);
    expect(stepShown(STEPS, "result", (step) => read.has(step))).toBe("fields");
    expect(stepShown(STEPS, "preview", () => false)).toBe("file");
  });
});
