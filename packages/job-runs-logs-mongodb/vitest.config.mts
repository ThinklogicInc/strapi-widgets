import { defineConfig } from 'vitest/config';

/** Unit tests: no database. The tests against real servers are in vitest.integration.config.mts. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.int.test.ts'],
  },
});
