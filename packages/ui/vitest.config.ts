import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // `pnpm test:coverage`: what the unit tests run of the sources.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}"],
      reporter: ["text-summary", "json-summary", "lcovonly"],
      reportsDirectory: "coverage/unit",
    },
  },
});
