import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Modules under test use Lingui's macros: compile them as the app does.
  plugins: [babel({ plugins: ["@lingui/babel-plugin-lingui-macro"] })],
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts", "components/**/*.test.ts"],
    // `pnpm test:coverage`: what the unit tests run of the sources. The
    // screens themselves are the journeys' (`pnpm test:e2e:coverage`).
    coverage: {
      provider: "v8",
      include: [
        "app/**/*.{ts,tsx}",
        "components/**/*.{ts,tsx}",
        "lib/**/*.{ts,tsx}",
      ],
      exclude: ["**/*.test.{ts,tsx}"],
      reporter: ["text-summary", "json-summary", "lcovonly"],
      reportsDirectory: "coverage/unit",
    },
  },
});
