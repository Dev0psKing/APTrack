import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

/**
 * Vitest configuration.
 *
 * Unit and contract tests live beside the modules (`src/**\/*.test.ts`) and in
 * the QA-owned `tests/` directory. Playwright specs, fixtures and the Node
 * coverage harness are not Vitest suites and are excluded so Vitest never
 * reports a file as "skipped" just because it was collected by the wrong
 * runner.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    exclude: [
      "node_modules/**",
      ".next/**",
      "e2e/**",
      "fixtures/**",
      "tests/coverage/**",
    ],
  },
});
