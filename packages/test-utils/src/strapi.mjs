/**
 * In-process Strapi for API tests (spike S7). Boots a compiled app (register, schema sync,
 * bootstrap) and mounts its HTTP server without listening on a port: drive it with
 * supertest(strapi.server.httpServer). Use Vitest's `pool: 'forks'` (one process per file).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const secret = () => randomBytes(32).toString('base64');

/** Throwaway secrets, so tests never depend on an app's .env. */
export const testSecrets = () => ({
  APP_KEYS: [secret(), secret(), secret(), secret()].join(','),
  API_TOKEN_SALT: secret(),
  ADMIN_JWT_SECRET: secret(),
  TRANSFER_TOKEN_SALT: secret(),
  JWT_SECRET: secret(),
  ENCRYPTION_KEY: secret(),
});

/**
 * @param {object} options
 * @param {string} options.appDir   the Strapi app (compiled: run its `build` first)
 * @param {string} [options.distDir] defaults to `<appDir>/dist`
 * @param {{client: 'sqlite'} | {client: 'postgres', url: string}} [options.database]
 *        SQLite (default) uses one file per Vitest worker; Postgres uses the URL as given
 * @param {Record<string, string>} [options.env] extra environment for the app
 * @param {boolean} [options.keepDatabase] keep this worker's SQLite file from a previous boot
 *        (for restart tests); by default each boot starts from an empty database
 */
export const setupStrapi = async ({
  appDir,
  distDir,
  database = { client: 'sqlite' },
  env = {},
  keepDatabase = false,
}) => {
  const worker = process.env.VITEST_POOL_ID ?? '0';
  const dbEnv =
    database.client === 'postgres'
      ? { DATABASE_CLIENT: 'postgres', DATABASE_URL: database.url }
      : { DATABASE_CLIENT: 'sqlite', DATABASE_FILENAME: `.tmp/test-${worker}.db` };
  if (database.client === 'sqlite') {
    mkdirSync(join(appDir, '.tmp'), { recursive: true });
    if (!keepDatabase) {
      rmSync(join(appDir, dbEnv.DATABASE_FILENAME), { force: true });
    }
  }
  // Process environment wins over the app's .env (Strapi's dotenv never overrides).
  Object.assign(process.env, {
    STRAPI_TELEMETRY_DISABLED: 'true',
    CRON_ENABLED: 'false',
    HOST: '127.0.0.1',
    ...testSecrets(),
    ...dbEnv,
    ...env,
  });
  if (database.client === 'postgres') {
    delete process.env.DATABASE_FILENAME;
  }
  // Load the app's own @strapi/strapi, not one resolved from this package.
  const { createStrapi } = createRequire(join(appDir, 'package.json'))('@strapi/strapi');
  const strapi = await createStrapi({ appDir, distDir: distDir ?? join(appDir, 'dist') }).load();
  await strapi.server.mount();
  return strapi;
};

/**
 * Stops Strapi without breaking Vitest. `strapi.destroy()` calls `process.removeAllListeners()`
 * with no arguments, which also removes Vitest's IPC listeners in a forked worker (EPIPE errors).
 * Only that no-argument call is ignored while destroy() runs; plugin destroy lifecycles still run.
 */
export const teardownStrapi = async (strapi) => {
  if (!strapi) {
    return;
  }
  const original = process.removeAllListeners;
  process.removeAllListeners = function removeAllListeners(...args) {
    return args.length > 0 ? original.apply(this, args) : this;
  };
  try {
    await strapi.destroy();
  } finally {
    process.removeAllListeners = original;
  }
};

/** Creates a super admin and returns its credentials (password generated, never logged). */
export const createSuperAdmin = async (strapi, { email = 'test-admin@test.local' } = {}) => {
  const password = `Tst-${randomBytes(12).toString('base64url')}-a1A`;
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  await strapi.service('admin::user').create({
    email,
    firstname: 'Test',
    lastname: 'Admin',
    password,
    isActive: true,
    roles: [superAdmin.id],
  });
  return { email, password };
};

/**
 * Creates an admin with a role holding only `permissions` (action UIDs such as
 * `plugin::job-runs.read`), for 403 tests. Returns its credentials (password generated, never
 * logged). Uses the admin role service's `create` and `assignPermissions` (Strapi 5).
 */
export const createAdmin = async (
  strapi,
  { email, permissions = [], firstname = 'Test', lastname = 'Limited' }
) => {
  const roles = strapi.service('admin::role');
  const role = await roles.create({
    name: `test-${randomBytes(4).toString('hex')}`,
    description: 'Created by a test',
  });
  await roles.assignPermissions(
    role.id,
    permissions.map((action) => ({ action, subject: null, properties: {}, conditions: [] }))
  );
  const password = `Tst-${randomBytes(12).toString('base64url')}-a1A`;
  await strapi.service('admin::user').create({
    email,
    firstname,
    lastname,
    password,
    isActive: true,
    roles: [role.id],
  });
  return { email, password };
};
