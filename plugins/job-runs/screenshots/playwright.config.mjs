/**
 * Screenshots of every admin page and state, for the UI reviews and the README, taken by the
 * compat runner on a fresh app in demo mode (made-up jobs and runs: compat/app/src/demo.ts):
 *
 *   pnpm --filter @thinklogicinc/strapi-plugin-job-runs run build
 *   JOB_RUNS_DEMO=true pnpm compat plugins/job-runs --strapi 5.60.0 --db postgres \
 *     --smoke plugins/job-runs/screenshots/ready.mjs --screenshots <dir>
 *   JOB_RUNS_DEMO=true JOB_RUNS_DEMO_CRON=off pnpm compat plugins/job-runs --strapi 5.60.0 \
 *     --smoke plugins/job-runs/screenshots/ready.mjs --screenshots <dir>
 *
 * The first leg (Postgres, cron on) takes every page and state; the second (SQLite, cron off:
 * history for this instance only, and the `none` lock) takes the configuration banners, with names
 * starting `cron-off-`. The normal smoke test needs the compat jobs, which demo mode replaces, so
 * ready.mjs stands in for it. seed.mjs runs first; capture.spec.mjs writes the PNGs to
 * SCREENSHOTS_DIR. Environment (set by the runner): BASE_URL, SEED_ADMIN_EMAIL,
 * SEED_ADMIN_PASSWORD (never logged), SCREENSHOTS_DIR, E2E_OUTPUT_DIR. Optional SCREENSHOTS_SCALE=2 for
 * the README images (2×, like content-tree's; default 1 for the reviews). Chromium only; no traces or
 * videos, which would record the passwords typed at login.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'capture.spec.mjs',
  globalSetup: './seed.mjs',
  outputDir: process.env.E2E_OUTPUT_DIR ?? join(tmpdir(), 'strapi-plugins-e2e-results'),
  reporter: [['list']],
  timeout: 300_000,
  expect: { timeout: 15_000 },
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:1337',
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: Number(process.env.SCREENSHOTS_SCALE ?? 1),
        colorScheme: 'light',
        // Clipboard access for the copy buttons; the browser is Playwright's own.
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
  ],
});
