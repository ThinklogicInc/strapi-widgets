/**
 * The README screenshots, taken by the compat runner on a fresh app (Strapi from the tested
 * table, the packed plugin, demo content only):
 *
 *   pnpm --filter @thinklogicinc/strapi-plugin-content-tree run build
 *   pnpm compat plugins/content-tree --strapi 5.60.0 --screenshots plugins/content-tree/docs/images
 *
 * seed.mjs builds the demo site first; capture.spec.mjs writes the PNGs to SCREENSHOTS_DIR.
 * Environment (set by the runner): BASE_URL, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD (never
 * logged), SCREENSHOTS_DIR, E2E_OUTPUT_DIR (Playwright's own results). Chromium only; no traces
 * or videos, which would record the password typed at login.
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
  timeout: 90_000,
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
        deviceScaleFactor: 2,
        colorScheme: 'light',
      },
    },
  ],
});
