import assert from 'node:assert/strict';

import type { LockHandle, LockProvider } from '../contracts.js';
import { sleep, type TestApi, withFreshStore } from './harness.js';

/**
 * Called before every test. Return **two providers on one backend**, standing in for two app
 * instances (for Postgres: two providers on separate connections to the same database), with no
 * locks held, and optionally a `cleanup` that runs after the test. One test calls
 * `first.destroy()`, so `cleanup` must cope with a destroyed provider.
 */
export type LockFactory = () => Promise<{
  first: LockProvider;
  second: LockProvider;
  cleanup?: () => Promise<void>;
}>;

export interface LockContractOptions {
  /**
   * Optional. Breaks the backend connection that holds `handle`'s lock, as a crash or a network
   * failure would (for Postgres: `pg_terminate_backend` on the holding session). When given, the
   * suite checks that `lost` fires, and, for providers with `releasedOnCrash`, that the other
   * instance can then take the lock.
   */
  breakConnection?: (target: {
    provider: LockProvider;
    handle: LockHandle;
    key: string;
  }) => Promise<void>;
  /** How long `lost` may take to fire after `breakConnection` (default 5000 ms). */
  lostWithinMs?: number;
}

const TTL_MS = 30_000;
const SHORT_TTL_MS = 1_000;
let counter = 0;

/**
 * A lock key for tests, unique within the process and across runs, in the plugin's
 * `job-runs:<jobName>` shape. Tests on a shared backend never see each other's keys.
 */
export const testLockKey = (): string => {
  counter += 1;
  return `job-runs:conformance-${Date.now().toString(36)}-${counter}`;
};

/**
 * The `LockProvider` conformance suite (spec §3.4, §7). Every lock provider that promises mutual
 * exclusion must pass it against a real backend (ADR-0009). The built-in `none` provider is
 * exempt: it never excludes anyone, by design.
 *
 * ```ts
 * describeLockProviderContract({ describe, it, beforeEach, afterEach }, async () => ({
 *   first: await createMyLock(connectionA),
 *   second: await createMyLock(connectionB),
 *   cleanup: async () => closeConnections(),
 * }));
 * ```
 */
export const describeLockProviderContract = (
  test: TestApi,
  factory: LockFactory,
  options: LockContractOptions = {}
) => {
  test.describe('LockProvider contract', () => {
    const pair = withFreshStore(test, async () => {
      const { first, second, cleanup } = await factory();
      return { store: { first, second }, cleanup };
    });
    const first = () => pair().first;
    const second = () => pair().second;

    const acquire = async (provider: LockProvider, key: string, ttlMs = TTL_MS) => {
      const handle = await provider.tryAcquire(key, { ttlMs });
      assert.ok(handle, `tryAcquire("${key}") should return a handle for a free key`);
      return handle;
    };

    test.it('declares its capabilities', () => {
      assert.equal(typeof first().capabilities?.releasedOnCrash, 'boolean');
    });

    test.it('acquires a free key, with a lost signal that has not fired', async () => {
      const handle = await acquire(first(), testLockKey());
      assert.ok(handle.lost instanceof AbortSignal, 'lost should be an AbortSignal');
      assert.equal(handle.lost.aborted, false);
      assert.equal(typeof handle.release, 'function');
      await handle.release();
    });

    test.it('refuses a key held by the other instance', async () => {
      const key = testLockKey();
      const held = await acquire(first(), key);
      assert.equal(await second().tryAcquire(key, { ttlMs: TTL_MS }), null);
      await held.release();
    });

    test.it('refuses a key already held in the same instance', async () => {
      const key = testLockKey();
      const held = await acquire(first(), key);
      assert.equal(await first().tryAcquire(key, { ttlMs: TTL_MS }), null);
      await held.release();
    });

    test.it('lets the other instance take the key once it is released', async () => {
      const key = testLockKey();
      const held = await acquire(first(), key);
      await held.release();
      const next = await acquire(second(), key);
      await next.release();
    });

    test.it('lets two instances racing for one key get exactly one handle', async () => {
      const key = testLockKey();
      const results = await Promise.all([
        first().tryAcquire(key, { ttlMs: TTL_MS }),
        second().tryAcquire(key, { ttlMs: TTL_MS }),
        first().tryAcquire(key, { ttlMs: TTL_MS }),
        second().tryAcquire(key, { ttlMs: TTL_MS }),
      ]);
      const handles = results.filter((handle): handle is LockHandle => handle !== null);
      assert.equal(handles.length, 1, `expected one handle, got ${handles.length}`);
      await handles[0]?.release();
    });

    test.it('keeps different keys independent', async () => {
      const a = await acquire(first(), testLockKey());
      const b = await acquire(second(), testLockKey());
      const c = await acquire(first(), testLockKey());
      await Promise.all([a.release(), b.release(), c.release()]);
    });

    test.it('releases safely more than once, never freeing a lock someone took since', async () => {
      const key = testLockKey();
      const held = await acquire(first(), key);
      await held.release();
      await held.release();
      const next = await acquire(second(), key);
      await held.release();
      assert.equal(
        await first().tryAcquire(key, { ttlMs: TTL_MS }),
        null,
        'a repeated release() freed the lock the other instance holds'
      );
      await next.release();
    });

    test.it('does not fire lost on release', async () => {
      const handle = await acquire(first(), testLockKey());
      await handle.release();
      await sleep(100);
      assert.equal(handle.lost.aborted, false);
    });

    test.it(
      'keeps the lock past ttlMs while the holder is alive (the lease is renewed)',
      async () => {
        const key = testLockKey();
        const held = await acquire(first(), key, SHORT_TTL_MS);
        await sleep(SHORT_TTL_MS * 2);
        assert.equal(held.lost.aborted, false, 'lost fired although nothing failed');
        assert.equal(
          await second().tryAcquire(key, { ttlMs: TTL_MS }),
          null,
          'the lock expired while its holder was alive'
        );
        await held.release();
      },
      10_000
    );

    test.it('releases every lock it holds on destroy()', async () => {
      const provider = first();
      if (!provider.destroy) return;
      const keys = [testLockKey(), testLockKey()];
      for (const key of keys) await acquire(provider, key);
      await provider.destroy();
      for (const key of keys) {
        const next = await acquire(second(), key);
        await next.release();
      }
    });

    test.it('reports key collisions only among the keys it was given', async () => {
      const provider = first();
      if (!provider.keyCollisions) return;
      const keys = [testLockKey(), testLockKey(), testLockKey()];
      const groups = await provider.keyCollisions(keys);
      assert.ok(Array.isArray(groups), 'keyCollisions should return a list');
      for (const group of groups) {
        assert.ok(Array.isArray(group) && group.length >= 2, 'each group has two or more keys');
        for (const key of group) assert.ok(keys.includes(key), `unknown key ${key} in a group`);
      }
      assert.deepEqual(await provider.keyCollisions([]), []);
    });

    const { breakConnection } = options;
    if (breakConnection) {
      const lostWithinMs = options.lostWithinMs ?? 5_000;
      test.it(
        'fires lost when the connection holding the lock breaks',
        async () => {
          const key = testLockKey();
          const provider = first();
          const handle = await acquire(provider, key);
          const fired = new Promise<void>((resolve) => {
            if (handle.lost.aborted) resolve();
            handle.lost.addEventListener('abort', () => resolve(), { once: true });
          });
          await breakConnection({ provider, handle, key });
          const timedOut = Symbol('timed out');
          const outcome = await Promise.race([fired, sleep(lostWithinMs).then(() => timedOut)]);
          assert.notEqual(outcome, timedOut, `lost did not fire within ${lostWithinMs} ms`);
          if (provider.capabilities.releasedOnCrash) {
            const next = await acquire(second(), key);
            await next.release();
          }
          await handle.release();
        },
        lostWithinMs + 10_000
      );
    }
  });
};
