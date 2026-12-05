// Mutation testing of the package: small changes made to the sources one
// at a time, each of which some test should fail on. Not part of `check`:
//
//   pnpm --filter @anygriddb/core test:mutation
//   pnpm --filter @anygriddb/core test:mutation --concurrency 4
//   pnpm --filter @anygriddb/core test:mutation --mutate "src/query/**/*.ts"
//
// The last run's results are kept in reports/mutation/: the next run tests
// again only the mutants whose code or tests changed. Delete the folder to
// start from nothing. STRYKER_CONCURRENCY sets how many workers run.

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  // Named: under pnpm the plugin is not beside the core, where it looks.
  plugins: ["@stryker-mutator/vitest-runner"],
  testRunner: "vitest",
  vitest: { configFile: "vitest.config.ts" },
  coverageAnalysis: "perTest",
  // A mutant of what runs when a module loads (a table's literal, a pattern
  // built once) is tested by reloading everything and running every test:
  // a sixth of the mutants, and nine tenths of a run's time: hours. Left
  // out until a run sets this to false.
  ignoreStatic: true,
  // No type checker: it set aside the mutants that break a type, and took
  // most of a whole run's time doing it. Those run like the others.
  mutate: [
    "src/**/*.ts",
    "!src/**/*.test.ts",
    // A table generated from a published file: data, no logic.
    "!src/query/windows-zones.ts",
  ],
  ...(process.env.STRYKER_CONCURRENCY
    ? { concurrency: Number(process.env.STRYKER_CONCURRENCY) }
    : {}),
  incremental: true,
  incrementalFile: "reports/mutation/incremental.json",
  reporters: ["html", "json", "clear-text", "progress"],
  htmlReporter: { fileName: "reports/mutation/index.html" },
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  clearTextReporter: { allowColor: false, logTests: false, maxTestsToLog: 0 },
  thresholds: { high: 80, low: 60, break: null },
  // Its copy of the package sits two levels below the repository, as the
  // package does: a test that reads a guide at the root finds it.
  tempDirName: "../../.stryker-tmp",
};
