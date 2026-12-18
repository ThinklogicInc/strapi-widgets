/**
 * Postgres for tests through Testcontainers (ADR-0011). Containers are named
 * `strapi-plugins-test-pg-<random>` (our naming rule). Testcontainers also starts its own
 * cleanup container, `testcontainers-ryuk-<session>`, which removes this session's containers
 * even if the run crashes; it's the one documented exception to the naming rule (CLAUDE.md).
 */
import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

/** The same image the Aspire AppHost runs (Aspire.Hosting.PostgreSQL 17.0.0). */
export const POSTGRES_IMAGE = 'postgres:18.6';
export const CONTAINER_PREFIX = 'strapi-plugins-test-pg-';

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/** Starts a Postgres container. Returns its connection URL, its name and a stop function. */
export const startPostgres = async ({ image = POSTGRES_IMAGE } = {}) => {
  const container = await new PostgreSqlContainer(image)
    .withName(`${CONTAINER_PREFIX}${randomBytes(4).toString('hex')}`)
    .withDatabase('strapi_test')
    .withUsername('strapi')
    .withPassword(randomBytes(16).toString('hex'))
    .start();
  return {
    url: container.getConnectionUri(),
    name: container.getName().replace(/^\//, ''),
    stop: () => container.stop(),
  };
};

/** The same server URL pointing at another database. */
export const databaseUrl = (url, name) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
};

/**
 * (Re)creates an empty database on the server and returns its URL, e.g. one per Vitest worker.
 * The name is checked against a strict pattern because identifiers can't be query parameters.
 */
export const createDatabase = async (url, name) => {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`invalid database name "${name}"`);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
  return databaseUrl(url, name);
};
