import { defineConfig } from "vitest/config";
import { coverage } from "./vitest.coverage";

export default defineConfig({
  test: {
    environment: "node",
    exclude: [
      "**/*.integration.test.ts",
      "**/*.samples.test.ts",
      "**/node_modules/**",
      "**/dist/**",
    ],
    coverage: coverage("unit"),
  },
});
