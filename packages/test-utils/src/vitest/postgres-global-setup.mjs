/**
 * Vitest globalSetup: one Postgres container for the whole run (S7: one container, one database
 * per worker). Tests read the server URL with `inject('postgresUrl')` and call
 * `createDatabase(url, \`test_${process.env.VITEST_POOL_ID}\`)`.
 *
 * Without Docker the URL is null and Postgres tests skip, except in CI (CI or TF_BUILD set),
 * where a missing Docker is an error.
 *
 *   // vitest.config.mjs
 *   test: { globalSetup: ['@thinklogicinc/test-utils/vitest/postgres-global-setup'] }
 */
import { spawnSync } from 'node:child_process';
import { startPostgres } from '../postgres.mjs';

const dockerAvailable = () =>
  spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'ignore' })
    .status === 0;

const inCi = () => Boolean(process.env.CI || process.env.TF_BUILD);

let postgres;

export const setup = async ({ provide }) => {
  if (!dockerAvailable()) {
    if (inCi()) {
      throw new Error('Docker is required for the Postgres tests in CI');
    }
    console.warn(
      "[test-utils] Docker isn't running: Postgres tests are skipped (SQLite tests still run)."
    );
    provide('postgresUrl', null);
    return;
  }
  postgres = await startPostgres();
  provide('postgresUrl', postgres.url);
};

export const teardown = async () => {
  await postgres?.stop();
};
