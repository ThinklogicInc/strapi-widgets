import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    pool: 'forks',
    testTimeout: 30_000,
    // Pulling the Postgres image on a fresh machine can take a while.
    hookTimeout: 180_000,
  },
});
