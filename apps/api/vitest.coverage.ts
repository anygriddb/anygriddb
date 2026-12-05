import type { CoverageV8Options } from "vitest/node";

/**
 * What `test:coverage` and the `test:integration:*:coverage` scripts
 * measure: the sources, without the tests and what only the tests run.
 * The engines' suite writes to coverage/engines (package.json).
 */
export function coverage(
  suite: "unit" | "integration",
): CoverageV8Options & { provider: "v8" } {
  return {
    provider: "v8",
    include: ["src/**/*.ts"],
    exclude: [
      "src/**/*.test.ts",
      "src/**/*.test-helpers.ts",
      "src/**/*.d.ts",
      "src/postgres-global.ts",
      "src/test-database.ts",
      "src/sources/samples/**",
    ],
    reporter: ["text-summary", "json-summary", "lcovonly"],
    reportsDirectory: `coverage/${suite}`,
  };
}
