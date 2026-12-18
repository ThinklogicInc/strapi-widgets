import { defineConfig } from 'vitest/config';

/**
 * Provider tests against a real Postgres (Testcontainers, ADR-0011): `pnpm --filter
 * @thinklogicinc/strapi-plugin-job-runs run test:integration`. Without Docker they're skipped,
 * except in CI. Tests that need Strapi itself run in apps/sandbox.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['server/src/**/*.int.test.ts'],
    globalSetup: ['@thinklogicinc/test-utils/vitest/postgres-global-setup'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
