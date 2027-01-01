import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the real stack (web + API + worker + Postgres + Redis + Mailpit).
 * Infra: docker compose -f docker-compose.dev.yml up -d
 * Then:  npm run e2e   (starts `npm run dev` if nothing is listening on :3000)
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", trace: "off", screenshot: "only-on-failure" },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } }, grep: /@desktop/ },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000/api/health",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
