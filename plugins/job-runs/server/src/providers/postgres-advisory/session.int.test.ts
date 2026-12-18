import type { LockHandle } from '@thinklogicinc/job-runs-provider-kit';
import {
  describeLockProviderContract,
  testLockKey,
} from '@thinklogicinc/job-runs-provider-kit/conformance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  connect as connectTo,
  destroyAfterTest,
  destroyWithin,
  freshDatabase,
  holderPid,
  holderPids,
  log,
  serverUrl,
  sleep,
  terminate,
} from './postgres.test-support';
import { createSessionLock } from './session';
import type { Knex } from './shared';
import { createTransactionLock } from './transaction';

/**
 * `postgres-advisory` in `session` mode against a real Postgres (spec §7, spike S9b, v0.3.0 exit
 * criteria). Two Knex instances on one database stand in for two app instances.
 */

const DATABASE = `locks_session_${process.env.VITEST_POOL_ID ?? '0'}`;
const KEEP_ALIVE_MS = 1000;
const TTL = { ttlMs: 30_000 };
const connect = (poolMax?: number) => connectTo(DATABASE, poolMax);

/**
 * Wraps every connection `knex` hands out so the test can see how many queries each one runs at
 * once. Knex calls pg's `client.query(config, callback)`; the promise form is counted too.
 */
const countQueriesInFlight = (knex: Knex) => {
  type PgQuery = (...args: unknown[]) => unknown;
  const client = (knex as unknown as { client: { acquireConnection(): Promise<unknown> } }).client;
  const acquire = client.acquireConnection.bind(client);
  const counted = new WeakSet<object>();
  const stats = { most: 0, queries: 0 };
  client.acquireConnection = async () => {
    const conn = (await acquire()) as { query: PgQuery };
    if (counted.has(conn)) return conn;
    counted.add(conn);
    let running = 0;
    const query = conn.query.bind(conn);
    conn.query = (...args: unknown[]) => {
      running += 1;
      stats.queries += 1;
      stats.most = Math.max(stats.most, running);
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          running -= 1;
        }
      };
      const last = args.at(-1);
      if (typeof last === 'function') {
        args[args.length - 1] = (...result: unknown[]) => {
          done();
          return (last as PgQuery)(...result);
        };
        return query(...args);
      }
      const result = query(...args);
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).then(done, done);
      } else done();
      return result;
    };
    return conn;
  };
  return stats;
};

const lostWithin = (handle: LockHandle, ms: number) =>
  new Promise<boolean>((resolve) => {
    if (handle.lost.aborted) resolve(true);
    handle.lost.addEventListener('abort', () => resolve(true), { once: true });
    setTimeout(() => resolve(false), ms);
  });

describe.skipIf(!serverUrl)('postgres-advisory, session mode (Postgres)', () => {
  let first: Knex;
  let second: Knex;

  beforeAll(async () => {
    await freshDatabase(DATABASE);
    first = connect();
    second = connect();
  });

  afterAll(async () => {
    await destroyWithin(first);
    await destroyWithin(second);
  });

  describeLockProviderContract(
    { describe, it, beforeEach, afterEach },
    async () => {
      const a = createSessionLock({ knex: first, log }, { keepAliveMs: KEEP_ALIVE_MS });
      const b = createSessionLock({ knex: second, log }, { keepAliveMs: KEEP_ALIVE_MS });
      return {
        first: a,
        second: b,
        cleanup: async () => {
          await a.destroy?.();
          await b.destroy?.();
        },
      };
    },
    {
      breakConnection: async ({ key }) => {
        const pid = await holderPid(second, key);
        expect(pid, `no backend holds ${key}`).toBeTypeOf('number');
        await terminate(second, pid);
      },
      lostWithinMs: KEEP_ALIVE_MS * 3,
    }
  );

  it('holds every lock on one connection, however many jobs run', async () => {
    const lock = destroyAfterTest(createSessionLock({ knex: first, log }, { keepAliveMs: 10_000 }));
    const keys = Array.from({ length: 8 }, () => testLockKey());
    const handles = await Promise.all(keys.map((key) => lock.tryAcquire(key, TTL)));
    expect(handles.every(Boolean)).toBe(true);
    const pids = new Set((await Promise.all(keys.map((key) => holderPids(second, key)))).flat());
    expect(pids.size).toBe(1);
    await lock.destroy?.();
    for (const key of keys) expect(await holderPids(second, key)).toEqual([]);
  });

  it('sends one query at a time on its connection (pg 9, v0.9.0)', async () => {
    const warnings: string[] = [];
    const onWarning = (warning: Error) => warnings.push(warning.message);
    process.on('warning', onWarning);
    const knex = connect();
    try {
      const stats = countQueriesInFlight(knex);
      // keepAliveMs 25: probes keep landing between the acquires, releases and health checks.
      const lock = destroyAfterTest(createSessionLock({ knex, log }, { keepAliveMs: 25 }));
      const keys = Array.from({ length: 12 }, () => testLockKey());
      for (let round = 0; round < 5; round += 1) {
        const [handles] = await Promise.all([
          Promise.all(keys.map((key) => lock.tryAcquire(key, TTL))),
          lock.healthCheck?.(),
          lock.healthCheck?.(),
        ]);
        expect(handles.every(Boolean)).toBe(true);
        await Promise.all([...handles.map((handle) => handle?.release()), lock.healthCheck?.()]);
        await sleep(30);
      }
      await lock.destroy?.();
      expect(stats.queries).toBeGreaterThan(5 * (2 * keys.length));
      expect(stats.most).toBe(1);
      // pg 8 warns once per process, so this only catches the first overlap; `most` is the check.
      expect(warnings.filter((message) => message.includes('already executing a query'))).toEqual(
        []
      );
    } finally {
      process.off('warning', onWarning);
      await destroyWithin(knex);
    }
  });

  it('refuses a second acquire of a held key in this process (session locks are re-entrant)', async () => {
    const key = testLockKey();
    const lock = destroyAfterTest(createSessionLock({ knex: first, log }, { keepAliveMs: 10_000 }));
    const other = destroyAfterTest(
      createSessionLock({ knex: second, log }, { keepAliveMs: 10_000 })
    );
    const held = await lock.tryAcquire(key, TTL);
    expect(await lock.tryAcquire(key, TTL)).toBeNull();
    // One release frees it: Postgres never counted a second hold.
    await held?.release();
    const next = await other.tryAcquire(key, TTL);
    expect(next).not.toBeNull();
    await next?.release();
    await lock.destroy?.();
    await other.destroy?.();
  });

  it('recycles the connection when an unlock fails, firing lost for every holder', async () => {
    // keepAliveMs 30 s: no probe runs during the test, so only the failed unlock recycles.
    const lock = destroyAfterTest(createSessionLock({ knex: first, log }, { keepAliveMs: 30_000 }));
    const other = destroyAfterTest(
      createSessionLock({ knex: second, log }, { keepAliveMs: 10_000 })
    );
    const keys = [testLockKey(), testLockKey(), testLockKey()];
    const [a, b, c] = (await Promise.all(keys.map((key) => lock.tryAcquire(key, TTL)))) as [
      LockHandle,
      LockHandle,
      LockHandle,
    ];
    const pid = await holderPid(second, keys[0] ?? '');
    await terminate(second, pid);

    await a.release(); // the unlock fails on the dead connection
    expect(await lostWithin(b, 2_000)).toBe(true);
    expect(await lostWithin(c, 2_000)).toBe(true);
    expect(a.lost.aborted).toBe(false); // released, so never lost

    // Every key is free, and the next acquire uses a fresh connection.
    for (const key of keys) {
      const handle = await other.tryAcquire(key, TTL);
      expect(handle).not.toBeNull();
      await handle?.release();
    }
    const again = await lock.tryAcquire(keys[0] ?? '', TTL);
    expect(again).not.toBeNull();
    const newPid = await holderPid(second, keys[0] ?? '');
    expect(newPid).toBeTypeOf('number');
    expect(newPid).not.toBe(pid);
    await b.release();
    await c.release();
    await lock.destroy?.();
    await other.destroy?.();
  });

  it('keeps transaction mode and session mode exclusive with each other', async () => {
    const key = testLockKey();
    const session = destroyAfterTest(
      createSessionLock({ knex: first, log }, { keepAliveMs: 10_000 })
    );
    const transaction = destroyAfterTest(
      createTransactionLock({ knex: second, log }, { maxConnections: 2, keepAliveMs: 10_000 })
    );
    const held = await session.tryAcquire(key, TTL);
    expect(await transaction.tryAcquire(key, TTL)).toBeNull();
    await held?.release();
    const next = await transaction.tryAcquire(key, TTL);
    expect(next).not.toBeNull();
    expect(await session.tryAcquire(key, TTL)).toBeNull();
    await next?.release();
    await session.destroy?.();
    await transaction.destroy?.();
  });

  describe('with idle_session_timeout = 2s on the server', () => {
    let strict: Knex;

    beforeAll(async () => {
      await first.raw(`alter database ${DATABASE} set idle_session_timeout = '2s'`);
      strict = connect(); // new connections pick the setting up
    });

    afterAll(async () => {
      await destroyWithin(strict);
      await first.raw(`alter database ${DATABASE} reset idle_session_timeout`);
    });

    it('keeps the locks with a keep-alive shorter than the timeout', async () => {
      const key = testLockKey();
      const lock = destroyAfterTest(
        createSessionLock({ knex: strict, log }, { keepAliveMs: 1000 })
      );
      const other = destroyAfterTest(
        createSessionLock({ knex: second, log }, { keepAliveMs: 10_000 })
      );
      const held = (await lock.tryAcquire(key, TTL)) as LockHandle;
      await sleep(4_500);
      expect(held.lost.aborted).toBe(false);
      expect(await other.tryAcquire(key, TTL)).toBeNull();
      await held.release();
      await lock.destroy?.();
      await other.destroy?.();
    });

    it('loses the locks, and fires lost, with a keep-alive longer than the timeout', async () => {
      const key = testLockKey();
      const lock = destroyAfterTest(
        createSessionLock({ knex: strict, log }, { keepAliveMs: 3000 })
      );
      const other = destroyAfterTest(
        createSessionLock({ knex: second, log }, { keepAliveMs: 10_000 })
      );
      const held = (await lock.tryAcquire(key, TTL)) as LockHandle;
      await sleep(4_500); // the server ended the idle session at 2 s; the probe at 3 s failed
      expect(held.lost.aborted).toBe(true);
      const next = await other.tryAcquire(key, TTL);
      expect(next).not.toBeNull();
      await next?.release();
      await held.release();
      await lock.destroy?.();
      await other.destroy?.();
    });
  });
});
