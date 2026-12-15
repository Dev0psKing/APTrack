import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright layout for the APTrack vertical slice.
 *
 * - The app is served from a production build on a dedicated port so a stray
 *   dev server cannot mask build regressions. `test:e2e` assumes `next build`
 *   already produced `.next`; CI runs the build gate before Playwright.
 * - `channel: "chrome"` uses the installed Google Chrome because the Playwright
 *   browser download is not available in this offline environment.
 * - Focused tests are forbidden, every spec runs, and failure artefacts
 *   (screenshot, trace) are retained for diagnosis. Playwright also supports
 *   failure video, but that requires its bundled ffmpeg executable, which is
 *   not installed in this offline workspace; set `APTRACK_E2E_VIDEO=1` after
 *   `playwright install ffmpeg` (CI provisions it) to turn video on.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:3123",
    channel: "chrome",
    headless: true,
    viewport: { width: 1280, height: 900 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: process.env.APTRACK_E2E_VIDEO === "1" ? "retain-on-failure" : "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "node node_modules/next/dist/bin/next start -p 3123",
    url: "http://127.0.0.1:3123/login",
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
  outputDir: "test-results",
});
