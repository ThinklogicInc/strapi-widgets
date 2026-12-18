/**
 * Browser tests for job-runs' admin pages (v0.7.0), against a running Strapi with the plugin and
 * its compat overlay jobs: a compat leg (`pnpm compat plugins/job-runs --strapi <v> --e2e`, also
 * the weekly canary), or by hand against any app with the same jobs. Needs:
 *   BASE_URL                                 the app, e.g. http://127.0.0.1:1337
 *   SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD    a super admin (never logged)
 *   E2E_OUTPUT_DIR (optional)                where failure screenshots go
 * Chromium only. No traces or videos: a trace would record the password typed at login.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.mjs',
  outputDir: process.env.E2E_OUTPUT_DIR ?? join(tmpdir(), 'strapi-plugins-e2e-results'),
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI || process.env.TF_BUILD ? 1 : 0,
  workers: 1,
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:1337',
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
