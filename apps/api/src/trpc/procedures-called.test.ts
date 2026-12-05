/**
 * Every procedure of the router is called by its name in a test: through
 * a caller in the API's tests (`.catalog.renameBase(`), or by its path in a
 * journey (`"catalog.renameBase"`). A procedure no test calls is only ever
 * reached by chance: one added without a test fails here.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appRouter } from "./router.js";

const SOURCES = new URL("../", import.meta.url);
const JOURNEYS = new URL("../../../web/e2e/", import.meta.url);

function texts(folder: URL, kept: (name: string) => boolean): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter(kept)
    .map((name) => readFileSync(new URL(name, folder), "utf8"));
}

const pattern = (path: string) => path.replaceAll(".", "\\.");

/** Whether a test calls the procedure, as a caller or by its path. */
function calledIn(
  path: string,
  tests: { api: string[]; journeys: string[] },
): boolean {
  const asCaller = new RegExp(`\\.${pattern(path)}\\(`, "u");
  const asPath = new RegExp(`["'\`/]${pattern(path)}["'\`?]`, "u");
  return (
    tests.api.some((text) => asCaller.test(text)) ||
    tests.journeys.some((text) => asPath.test(text))
  );
}

describe("a procedure called by its name in a test", () => {
  it("tells a call from a mention", () => {
    const tests = {
      api: [
        'await owner.call().catalog.renameBase({ id, name: "B" });',
        'tokenMayCall(limited, "mutation", "shortcuts.pin");',
      ],
      journeys: ['await call(page, "admin.sources.setSync", { id });'],
    };
    expect(calledIn("catalog.renameBase", tests)).toBe(true);
    expect(calledIn("admin.sources.setSync", tests)).toBe(true);
    expect(calledIn("shortcuts.pin", tests)).toBe(false);
    expect(calledIn("catalog.rename", tests)).toBe(false);
    expect(calledIn("sources.setSync", tests)).toBe(false);
  });

  it("is every procedure", () => {
    const tests = {
      api: texts(SOURCES, (name) => name.endsWith(".test.ts")),
      journeys: texts(JOURNEYS, (name) => name.endsWith(".ts")),
    };
    const procedures = Object.keys(appRouter._def.procedures).sort((a, b) =>
      a.localeCompare(b),
    );
    expect(procedures.filter((path) => !calledIn(path, tests))).toEqual([]);
  });
});
