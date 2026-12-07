import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests drive the whole running stack in a browser: web, API, worker, Postgres and
 * Mailpit. Start it first with `docker compose up`, then `pnpm test:e2e` (README: Testing approach).
 */
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  // Refunds and emails go through the worker's queues, so a test takes a few seconds.
  timeout: 60_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // The phone layout of the same flow (step 7.2); Chromium too, so no other browser is needed.
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
})
