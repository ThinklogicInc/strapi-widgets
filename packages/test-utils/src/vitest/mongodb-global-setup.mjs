/**
 * Vitest globalSetup: one container per MongoDB-compatible server for the whole run, started in
 * parallel. Tests read `inject('mongoServers')`: a list of `{ key, uri }` (an empty list without
 * Docker). `JOB_RUNS_MONGODB_SERVERS` picks a subset (see `selectedMongoServers`).
 *
 * Without Docker the tests skip, except in CI (CI or TF_BUILD set), where a missing Docker is an
 * error.
 *
 *   // vitest.config.mjs
 *   test: { globalSetup: ['@thinklogicinc/test-utils/vitest/mongodb-global-setup'] }
 */
import { spawnSync } from 'node:child_process';
import { selectedMongoServers, startMongoServer } from '../mongodb.mjs';

const dockerAvailable = () =>
  spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'ignore' })
    .status === 0;

const inCi = () => Boolean(process.env.CI || process.env.TF_BUILD);

let servers = [];

export const setup = async ({ provide }) => {
  const keys = selectedMongoServers();
  if (!dockerAvailable()) {
    if (inCi()) {
      throw new Error('Docker is required for the MongoDB tests in CI');
    }
    console.warn("[test-utils] Docker isn't running: MongoDB tests are skipped.");
    provide('mongoServers', []);
    return;
  }
  const started = await Promise.allSettled(keys.map((key) => startMongoServer(key)));
  servers = started.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  const failed = started.find((result) => result.status === 'rejected');
  if (failed) {
    await Promise.allSettled(servers.map((server) => server.stop()));
    servers = [];
    throw failed.reason;
  }
  provide(
    'mongoServers',
    servers.map(({ key, uri }) => ({ key, uri }))
  );
};

export const teardown = async () => {
  await Promise.allSettled(servers.map((server) => server.stop()));
};
