import { createRequire } from 'node:module';

import { inject, onTestFinished } from 'vitest';

import type { Knex } from './shared';

declare module 'vitest' {
  interface ProvidedContext {
    postgresUrl: string | null;
  }
}

/**
 * Helpers for the `postgres-advisory` tests against a real Postgres (`*.int.test.ts`). Test code
 * only: nothing in the plugin's runtime imports this file.
 */

// Knex comes with Strapi's database package; the plugin never imports it at runtime.
const requireHere = createRequire(import.meta.url);
export const makeKnex = createRequire(requireHere.resolve('@strapi/database'))('knex') as (
  config: object
) => Knex;

/** The Testcontainers server from the global setup, or null without Docker. */
export const serverUrl = inject('postgresUrl');

export const log = { debug() {}, info() {}, warn() {}, error() {} };
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/** A fresh, empty database for one test file; the name is a checked identifier. */
export const freshDatabase = async (name: string) => {
  if (!IDENTIFIER.test(name)) throw new Error(`invalid database name "${name}"`);
  const admin = makeKnex({ client: 'pg', connection: serverUrl, pool: { min: 0, max: 1 } });
  // An identifier can't be a bound parameter; `name` was checked above.
  await admin.raw(`drop database if exists ${name} with (force)`);
  await admin.raw(`create database ${name}`);
  await admin.destroy();
  return name;
};

/** A Knex instance on `database`, standing in for one app instance's pool. */
export const connect = (database: string, poolMax = 6) => {
  const url = new URL(serverUrl ?? 'postgres://unused');
  url.pathname = `/${database}`;
  return makeKnex({
    client: 'pg',
    connection: url.toString(),
    pool: { min: 0, max: poolMax },
    acquireConnectionTimeout: 5_000,
  });
};

/** The backends holding `key`'s advisory lock (both halves of the two-key form). */
export const holderPids = async (knex: Knex, key: string) => {
  const result = (await knex.raw(
    `select pid from pg_locks
      where locktype = 'advisory' and granted and objsubid = 2
        and classid::bigint = (hashtext('job-runs')::bigint & 4294967295)
        and objid::bigint = (hashtext(?)::bigint & 4294967295)`,
    [key]
  )) as { rows: Array<{ pid: number }> };
  return result.rows.map((row) => row.pid);
};

export const holderPid = async (knex: Knex, key: string) => (await holderPids(knex, key))[0];

const TERMINATE_WAIT_MS = 5_000;

/**
 * Ends the backend `pid` and waits until it has exited, as a crashed app instance would.
 *
 * Plain `pg_terminate_backend(pid)` only sends the signal. The backend tells its client the
 * connection is ending *before* it releases its advisory locks on the way out, so a test could see
 * `lost` fire and then find the lock still held by the dying backend (the flaky CI failure in
 * run 69738). The timeout form (Postgres 14+) waits until the process is gone; session locks are
 * released before that.
 */
export const terminate = async (knex: Knex, pid: number | undefined) => {
  if (typeof pid !== 'number') throw new Error('terminate: no backend pid to end');
  const result = (await knex.raw('select pg_terminate_backend(?, ?) as gone', [
    pid,
    TERMINATE_WAIT_MS,
  ])) as { rows: Array<{ gone: boolean }> };
  if (result.rows[0]?.gone !== true) {
    throw new Error(`terminate: backend ${pid} still running after ${TERMINATE_WAIT_MS} ms`);
  }
};

/**
 * `knex.destroy()` with a time limit. Knex waits for every checked-out connection to come back, so
 * a lock a test never destroyed would hang the hook until its timeout; this fails fast and says why.
 */
export const destroyWithin = async (knex: Knex | undefined, ms = 10_000) => {
  if (!knex) return;
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const pool = (knex as unknown as { client?: { pool?: { numUsed?: () => number } } }).client
        ?.pool;
      const used = pool?.numUsed?.() ?? 'some';
      reject(
        new Error(
          `knex.destroy() didn't finish within ${ms} ms: ${used} connection(s) still checked out (a lock wasn't destroyed)`
        )
      );
    }, ms);
  });
  try {
    await Promise.race([knex.destroy(), timedOut]);
  } finally {
    clearTimeout(timer);
  }
};

/** Destroys `provider` when the current test finishes, whether it passed or failed. */
export const destroyAfterTest = <P extends { destroy?: () => Promise<void> }>(provider: P): P => {
  onTestFinished(async () => {
    await provider.destroy?.();
  });
  return provider;
};
