import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTAINER_PREFIX,
  createDatabase,
  POSTGRES_IMAGE,
  startPostgres,
} from '../../src/postgres.mjs';

const dockerAvailable =
  spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'ignore' })
    .status === 0;
const inCi = Boolean(process.env.CI || process.env.TF_BUILD);

const query = async (url, sql) => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
};

/** Our container, found by its exact name only (owned-resources rule: always filter by name). */
const containerExists = (name) =>
  spawnSync('docker', ['ps', '-a', '--filter', `name=^${name}$`, '--format', '{{.Names}}'], {
    encoding: 'utf8',
  }).stdout.trim() === name;

describe.skipIf(!dockerAvailable && !inCi)('startPostgres (Testcontainers)', () => {
  let postgres;

  beforeAll(async () => {
    postgres = await startPostgres();
  });

  afterAll(async () => {
    await postgres?.stop();
  });

  it('names the container with our prefix', () => {
    expect(postgres.name.startsWith(CONTAINER_PREFIX)).toBe(true);
    expect(containerExists(postgres.name)).toBe(true);
  });

  it('serves queries on the returned URL (the AppHost image)', async () => {
    const [row] = await query(postgres.url, 'select version() as v');
    // From the image tag, so bumping the image (with the AppHost's Aspire version) can't leave
    // this test behind: it expected 18.3 after the move to 18.6 (build 69839).
    const tag = POSTGRES_IMAGE.split(':')[1] ?? '';
    expect(tag).toMatch(/^\d+\.\d+$/);
    expect(row.v.startsWith(`PostgreSQL ${tag} `)).toBe(true);
  });

  it('creates isolated per-worker databases, and recreates them empty', async () => {
    const a = await createDatabase(postgres.url, 'worker_1');
    await query(a, 'create table marker (id int)');
    const again = await createDatabase(postgres.url, 'worker_1');
    const tables = await query(again, "select tablename from pg_tables where tablename = 'marker'");
    expect(tables).toHaveLength(0);
    const b = await createDatabase(postgres.url, 'worker_2');
    expect(new URL(b).pathname).toBe('/worker_2');
  });

  it('rejects database names that could inject SQL', async () => {
    await expect(createDatabase(postgres.url, 'x"; drop database postgres; --')).rejects.toThrow(
      /invalid database name/
    );
  });

  it('removes the container when stopped', async () => {
    const { name } = postgres;
    await postgres.stop();
    postgres = undefined;
    expect(containerExists(name)).toBe(false);
  });
});
