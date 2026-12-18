import { defineConfig } from 'vitest/config';

/**
 * The log store against real servers (Testcontainers): MongoDB 7, 8 and 9 and DocumentDB Local
 * (the engine of Azure Cosmos DB for MongoDB vCore). `JOB_RUNS_MONGODB_SERVERS=mongo-8` runs one.
 * Without Docker the tests skip, except in CI.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.int.test.ts'],
    globalSetup: ['@thinklogicinc/test-utils/vitest/mongodb-global-setup'],
    testTimeout: 30_000,
    hookTimeout: 240_000,
  },
});
