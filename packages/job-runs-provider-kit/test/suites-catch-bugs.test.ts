import { describe, expect, it } from 'vitest';
import {
  describeLockProviderContract,
  describeLogStoreContract,
  describeNotifierContract,
  describeRunStoreContract,
  type LockContractOptions,
} from '../src/conformance/index.js';
import type { LockHandle, LockProvider, LogStore, RunStore } from '../src/contracts.js';
import type { Notification, Notifier, NotifierModule } from '../src/notifier.js';
import {
  createMemoryLockBackend,
  createMemoryLockProvider,
  type MemoryLockBackend,
} from './memory-locks.js';
import { createMemoryLogStore, createMemoryRunStore } from './memory-stores.js';

/**
 * A suite that passes a broken store is useless. Each case breaks one rule of the contract and
 * checks that the matching suite test fails, by collecting the suite's tests and running them
 * with a recording test API instead of registering them with Vitest.
 */
type Recorded = { name: string; fn: () => Promise<void> | void };

const collect = (define: (api: Parameters<typeof describeRunStoreContract>[0]) => void) => {
  const tests: Recorded[] = [];
  const before: Array<() => Promise<void> | void> = [];
  const after: Array<() => Promise<void> | void> = [];
  define({
    describe: (_name, fn) => fn(),
    it: (name, fn) => tests.push({ name, fn }),
    beforeEach: (fn) => before.push(fn),
    afterEach: (fn) => after.push(fn),
  });
  return async (name: string) => {
    const found = tests.find((t) => t.name === name);
    if (!found) {
      throw new Error(`no suite test named "${name}"`);
    }
    for (const fn of before) await fn();
    try {
      await found.fn();
      return 'passed';
    } catch {
      return 'failed';
    } finally {
      for (const fn of after) await fn();
    }
  };
};

const runStoreWith = (change: (store: RunStore) => RunStore) =>
  collect((api) =>
    describeRunStoreContract(api, async () => ({ store: change(createMemoryRunStore()) }))
  );
const logStoreWith = (change: (store: LogStore) => LogStore) =>
  collect((api) =>
    describeLogStoreContract(api, async () => ({ store: change(createMemoryLogStore()) }))
  );

describe('the conformance suites catch broken stores', () => {
  it('a run store that accepts a duplicate runId', async () => {
    const run = runStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      create: async (input) => {
        if (await store.get(input.runId)) return;
        await store.create(input);
      },
    }));
    expect(await run('rejects a second run with the same runId')).toBe('failed');
  });

  it('a run store that lists oldest first', async () => {
    const run = runStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      list: async (q) => {
        const page = await store.list({ ...q, limit: 1000, cursor: undefined });
        return { items: page.items.reverse().slice(0, q.limit), nextCursor: null };
      },
    }));
    expect(
      await run('lists one job newest first, with cursor pages that cover every run once')
    ).toBe('failed');
  });

  it('a run store that prunes running runs', async () => {
    const run = runStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      prune: async (policy) => {
        const result = await store.prune(policy);
        for (const stale of await store.findStale(-1)) {
          result.deletedRunIds.push(stale.runId);
        }
        return result;
      },
    }));
    expect(await run('keeps runs younger than days, and never prunes running runs')).toBe('failed');
  });

  it('a log store that returns lines in insertion order', async () => {
    const run = logStoreWith(() => {
      const lines: Parameters<LogStore['append']>[0] = [];
      return {
        ...createMemoryLogStore(),
        append: async (entries) => {
          lines.push(...entries);
        },
        query: async ({ runId, limit }) => ({
          items: lines.filter((l) => l.runId === runId).slice(0, limit),
          nextCursor: null,
        }),
      };
    });
    expect(await run('stores a batch and returns it ordered by seq, fields round-tripped')).toBe(
      'failed'
    );
  });

  it('a log store that ignores the source filter', async () => {
    const run = logStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      query: (q) => store.query({ ...q, sources: undefined }),
    }));
    expect(await run('filters by source (job-runs v0.6.0)')).toBe('failed');
  });

  it('a log store that rejects a bad cursor without the invalid-cursor code', async () => {
    const run = logStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      query: async (q) => {
        if (q.cursor === 'not-a-cursor!!') throw new Error('bad cursor');
        return store.query(q);
      },
    }));
    expect(await run('rejects a cursor it did not issue, with code invalid-cursor')).toBe('failed');
  });

  it('a log store whose count includes other runs', async () => {
    const run = logStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      count: async () => 99,
    }));
    expect(await run('counts the lines of a run (when it has count)')).toBe('failed');
  });

  it('a run store that treats a bad cursor as the first page', async () => {
    const run = runStoreWith((store) => ({
      ...store,
      capabilities: store.capabilities,
      list: (q) => store.list({ ...q, cursor: undefined }),
    }));
    expect(await run('rejects a cursor it did not issue, with code invalid-cursor')).toBe('failed');
  });

  it('a log store without native TTL that has no pruneOlderThan', async () => {
    const run = logStoreWith((store) => ({ ...store, pruneOlderThan: undefined }));
    expect(
      await run('declares its capabilities, with pruneOlderThan when it has no native TTL')
    ).toBe('failed');
  });
});

/** Two providers built by `make` on one fresh in-memory backend per test. */
const lockWith = (
  make: (backend: MemoryLockBackend) => LockProvider,
  options: (backend: () => MemoryLockBackend) => LockContractOptions = () => ({})
) => {
  let backend = createMemoryLockBackend();
  return collect((api) =>
    describeLockProviderContract(
      api,
      async () => {
        backend = createMemoryLockBackend();
        return { first: make(backend), second: make(backend) };
      },
      options(() => backend)
    )
  );
};

const holder = (backend: MemoryLockBackend, key: string) => backend.held.get(key);

describe('the lock suite catches broken lock providers', () => {
  it('a provider that never refuses (like the built-in none)', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      return {
        ...real,
        tryAcquire: async (key, opts) =>
          (await real.tryAcquire(key, opts)) ?? {
            lost: new AbortController().signal,
            release: async () => {},
          },
      };
    });
    expect(await run('refuses a key held by the other instance')).toBe('failed');
  });

  it('a provider that is re-entrant within one instance', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      const own = new Set<string>();
      return {
        ...real,
        tryAcquire: async (key, opts) => {
          const handle = await real.tryAcquire(key, opts);
          if (handle) {
            own.add(key);
            return handle;
          }
          return own.has(key)
            ? { lost: new AbortController().signal, release: async () => {} }
            : null;
        },
      };
    });
    expect(await run('refuses a key already held in the same instance')).toBe('failed');
  });

  it('a provider whose release does nothing', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      return {
        ...real,
        tryAcquire: async (key, opts) => {
          const handle = await real.tryAcquire(key, opts);
          return handle && { lost: handle.lost, release: async () => {} };
        },
      };
    });
    expect(await run('lets the other instance take the key once it is released')).toBe('failed');
  });

  it('a provider whose release frees the key whoever holds it', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      return {
        ...real,
        tryAcquire: async (key, opts) => {
          const handle = await real.tryAcquire(key, opts);
          return (
            handle && {
              lost: handle.lost,
              release: async () => {
                backend.held.delete(key);
              },
            }
          );
        },
      };
    });
    expect(
      await run('releases safely more than once, never freeing a lock someone took since')
    ).toBe('failed');
  });

  it('a provider that checks and takes a key with an await in between', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      return {
        ...real,
        tryAcquire: async (key, opts) => {
          if (backend.held.has(key)) return null;
          await new Promise((resolve) => setTimeout(resolve, 5));
          backend.held.delete(key);
          return real.tryAcquire(key, opts);
        },
      };
    });
    expect(await run('lets two instances racing for one key get exactly one handle')).toBe(
      'failed'
    );
  });

  it('a provider that fires lost on release', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      return {
        ...real,
        tryAcquire: async (key, opts) => {
          const handle = await real.tryAcquire(key, opts);
          if (!handle) return null;
          const controller = new AbortController();
          return {
            lost: controller.signal,
            release: async () => {
              await handle.release();
              controller.abort();
            },
          };
        },
      };
    });
    expect(await run('does not fire lost on release')).toBe('failed');
  });

  it('a provider whose lease expires after ttlMs', async () => {
    const run = lockWith((backend) => {
      const real = createMemoryLockProvider(backend);
      return {
        ...real,
        tryAcquire: async (key, opts) => {
          const handle = await real.tryAcquire(key, opts);
          if (handle) {
            const token = holder(backend, key);
            setTimeout(() => {
              if (holder(backend, key) === token) backend.held.delete(key);
            }, opts.ttlMs).unref();
          }
          return handle;
        },
      };
    });
    expect(
      await run('keeps the lock past ttlMs while the holder is alive (the lease is renewed)')
    ).toBe('failed');
  }, 10_000);

  it('a provider whose destroy releases nothing', async () => {
    const run = lockWith((backend) => ({
      ...createMemoryLockProvider(backend),
      destroy: async () => {},
    }));
    expect(await run('releases every lock it holds on destroy()')).toBe('failed');
  });

  it('a provider that reports keys it was not given as collisions', async () => {
    const run = lockWith((backend) => ({
      ...createMemoryLockProvider(backend),
      keyCollisions: async (keys: string[]) =>
        keys.length ? [[keys[0] ?? '', 'job-runs:other']] : [],
    }));
    expect(await run('reports key collisions only among the keys it was given')).toBe('failed');
  });

  it('a provider that does not notice its connection breaking', async () => {
    const run = lockWith(
      (backend) => createMemoryLockProvider(backend),
      (backend) => ({
        // The key is freed (as Postgres would), but the provider never fires lost.
        breakConnection: async ({ key }: { handle: LockHandle; key: string }) => {
          backend().held.delete(key);
        },
        lostWithinMs: 200,
      })
    );
    expect(await run('fires lost when the connection holding the lock breaks')).toBe('failed');
  });
});

/** Notifier cases: each breaks one rule of the notifier contract. */
const notifierWith = (
  notifier: Notifier,
  options: Parameters<typeof describeNotifierContract>[2] = {},
  extras: { breakTarget?: () => void } = {}
) =>
  collect((api) => describeNotifierContract(api, async () => ({ notifier, ...extras }), options));

describe('the notifier suite catches broken notifiers', () => {
  it('a notifier that changes the notification', async () => {
    const run = notifierWith({
      send: async (n: Notification) => {
        try {
          (n.text as { title: string }).title = 'changed';
        } catch {
          // frozen: changing it throws in strict mode, which is a failure too
          throw new Error('tried to change the notification');
        }
      },
    });
    expect(await run('delivers a notification, without changing it')).toBe('failed');
  });

  it('a notifier that ignores an aborted signal', async () => {
    const run = notifierWith({ send: async () => {} });
    expect(await run('rejects when the signal is already aborted (it was given up on)')).toBe(
      'failed'
    );
  });

  it('a notifier that reports failure with a non-boolean retryable', async () => {
    let broken = false;
    const run = notifierWith(
      {
        send: async ({ id }, { signal }) => {
          if (signal.aborted) throw new Error('aborted');
          if (broken) throw Object.assign(new Error(`failed ${id}`), { retryable: 'maybe' });
        },
      },
      {},
      {
        breakTarget: () => {
          broken = true;
        },
      }
    );
    expect(await run('reports a failing target by rejecting with a well-formed error')).toBe(
      'failed'
    );
  });

  it('a notifier whose validateOptions echoes a secret', async () => {
    const module: NotifierModule<unknown> = {
      validateOptions: (raw) => {
        throw new Error(`invalid options ${JSON.stringify(raw)}`);
      },
      init: () => ({ send: async () => {} }),
    };
    const run = notifierWith(
      {
        send: async (_n, { signal }) => {
          if (signal.aborted) throw new Error('aborted');
        },
      },
      { module, secret: { options: { token: 'xoxb-secret-1' }, value: 'xoxb-secret-1' } }
    );
    expect(await run('rejects invalid options at startup, without echoing secrets')).toBe('failed');
  });
});
