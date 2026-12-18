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
  log,
  serverUrl,
  sleep,
  terminate,
} from './postgres.test-support';
import type { Knex } from './shared';
import { createTransactionLock } from './transaction';

/**
 * `postgres-advisory` in `transaction` mode against a real Postgres (spec §7, v0.3.0 exit
 * criteria). Two Knex instances on one database stand in for two app instances. Strapi itself
 * (the runner, its pool) is tested in apps/sandbox/tests/job-runs-locks.test.mjs.
 */

const DATABASE = `locks_tx_${process.env.VITEST_POOL_ID ?? '0'}`;
const KEEP_ALIVE_MS = 1000;
const connect = (poolMax?: number) => connectTo(DATABASE, poolMax);

describe.skipIf(!serverUrl)('postgres-advisory, transaction mode (Postgres)', () => {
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
      const a = createTransactionLock(
        { knex: first, log },
        { maxConnections: 4, keepAliveMs: KEEP_ALIVE_MS }
      );
      const b = createTransactionLock(
        { knex: second, log },
        { maxConnections: 4, keepAliveMs: KEEP_ALIVE_MS }
      );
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

  it('enforces maxConnections with a lock-capacity error, while other queries still run', async () => {
    const lock = destroyAfterTest(
      createTransactionLock({ knex: first, log }, { maxConnections: 2, keepAliveMs: 10_000 })
    );
    const held = [
      await lock.tryAcquire(testLockKey(), { ttlMs: 30_000 }),
      await lock.tryAcquire(testLockKey(), { ttlMs: 30_000 }),
    ];
    expect(held.every(Boolean)).toBe(true);
    await expect(lock.tryAcquire(testLockKey(), { ttlMs: 30_000 })).rejects.toMatchObject({
      code: 'lock-capacity',
    });
    // The pool (max 6) still has room for ordinary queries.
    await expect(first.raw('select 1')).resolves.toBeDefined();

    await held[0]?.release();
    const next = await lock.tryAcquire(testLockKey(), { ttlMs: 30_000 });
    expect(next).not.toBeNull();
    await lock.destroy?.();
  });

  it('counts a refused key against nothing: the slot is freed at once', async () => {
    const key = testLockKey();
    const holder = destroyAfterTest(
      createTransactionLock({ knex: second, log }, { maxConnections: 4, keepAliveMs: 10_000 })
    );
    const lock = destroyAfterTest(
      createTransactionLock({ knex: first, log }, { maxConnections: 1, keepAliveMs: 10_000 })
    );
    const held = await holder.tryAcquire(key, { ttlMs: 30_000 });
    expect(await lock.tryAcquire(key, { ttlMs: 30_000 })).toBeNull();
    // The refused attempt gave its slot back, so the one slot is free for another key.
    const other = await lock.tryAcquire(testLockKey(), { ttlMs: 30_000 });
    expect(other).not.toBeNull();
    await held?.release();
    await lock.destroy?.();
    await holder.destroy?.();
  });

  describe('with idle_in_transaction_session_timeout = 2s on the server', () => {
    let strict: Knex;

    beforeAll(async () => {
      await first.raw(`alter database ${DATABASE} set idle_in_transaction_session_timeout = '2s'`);
      strict = connect(); // new connections pick the setting up
    });

    afterAll(async () => {
      await destroyWithin(strict);
      await first.raw(`alter database ${DATABASE} reset idle_in_transaction_session_timeout`);
    });

    it('keeps the lock with a keep-alive shorter than the timeout', async () => {
      const key = testLockKey();
      const lock = destroyAfterTest(
        createTransactionLock({ knex: strict, log }, { maxConnections: 2, keepAliveMs: 1000 })
      );
      const other = destroyAfterTest(
        createTransactionLock({ knex: second, log }, { maxConnections: 2, keepAliveMs: 10_000 })
      );
      const held = (await lock.tryAcquire(key, { ttlMs: 30_000 })) as LockHandle;
      await sleep(4_500);
      expect(held.lost.aborted).toBe(false);
      expect(await other.tryAcquire(key, { ttlMs: 30_000 })).toBeNull();
      await held.release();
      await lock.destroy?.();
      await other.destroy?.();
    });

    it('loses the lock, and fires lost, with a keep-alive longer than the timeout', async () => {
      const key = testLockKey();
      const lock = destroyAfterTest(
        createTransactionLock({ knex: strict, log }, { maxConnections: 2, keepAliveMs: 3000 })
      );
      const other = destroyAfterTest(
        createTransactionLock({ knex: second, log }, { maxConnections: 2, keepAliveMs: 10_000 })
      );
      const held = (await lock.tryAcquire(key, { ttlMs: 30_000 })) as LockHandle;
      await sleep(4_500); // the server ended the idle transaction at 2 s; the probe at 3 s failed
      expect(held.lost.aborted).toBe(true);
      const next = await other.tryAcquire(key, { ttlMs: 30_000 });
      expect(next).not.toBeNull();
      await next?.release();
      await held.release();
      await lock.destroy?.();
      await other.destroy?.();
    });
  });

  it('finds no collisions among ordinary keys, and finds a real hashtext collision', async () => {
    const lock = destroyAfterTest(
      createTransactionLock({ knex: first, log }, { maxConnections: 1, keepAliveMs: 10_000 })
    );
    expect(await lock.keyCollisions?.(['job-runs:a', 'job-runs:b', 'job-runs:c'])).toEqual([]);
    // Two keys with the same hashtext: 200,000 keys give about 4.6 collisions on average.
    const found = (await first.raw(
      `select array_agg(k order by k) as keys
         from (select 'job-runs:job-' || i as k from generate_series(1, 200000) i) t
        group by hashtext(k) having count(*) > 1
        limit 1`
    )) as { rows: Array<{ keys: string[] }> };
    const pair = found.rows[0]?.keys.slice(0, 2);
    // hashtext is deterministic, so this range always has a collision.
    expect(pair).toHaveLength(2);
    if (!pair) return;
    expect(await lock.keyCollisions?.([pair[0] ?? '', 'job-runs:other', pair[1] ?? ''])).toEqual([
      pair,
    ]);
  });
});
