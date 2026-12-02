import { defineConfig } from 'vitest/config';

/**
 * Unit tests for the plugin's server services and admin utilities. They run against an in-memory
 * fake Strapi (tests/helpers/fake-strapi.ts); real-database tests are planned (ADR-0015
 * decision 11).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'server/src/**/*.test.ts',
      'admin/src/**/*.test.ts',
      'tests/**/*.test.ts',
      // The screenshot demo content (screenshots/demo-content.mjs) stays fictional and valid.
      'screenshots/**/*.test.mjs',
    ],
    coverage: {
      include: ['server/src/services/**/*.ts', 'admin/src/utils/**/*.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
