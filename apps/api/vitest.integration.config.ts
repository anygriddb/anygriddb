import { defineConfig } from "vitest/config";
import { coverage } from "./vitest.coverage";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts"],
    globalSetup: ["./src/postgres-global.ts"],
    fileParallelism: false,
    hookTimeout: 120_000,
    testTimeout: 60_000,
    coverage: coverage("integration"),
  },
});
