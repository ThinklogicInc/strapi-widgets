import assert from 'node:assert/strict';

import type { LogStore } from '../contracts.js';
import type { LogEntry } from '../types.js';
import {
  assertSameInstant,
  type StoreFactory,
  type TestApi,
  testRunId,
  withFreshStore,
} from './harness.js';

const entry = (runId: string, seq: number, overrides: Partial<LogEntry> = {}): LogEntry => ({
  runId,
  seq,
  timestamp: new Date(),
  level: 'info',
  message: `line ${seq}`,
  context: null,
  source: 'job',
  ...overrides,
});

/**
 * The `LogStore` conformance suite (spec §3.4). Every log store, built-in or add-on, must pass it
 * against a real backend (ADR-0009). Usage is the same as `describeRunStoreContract`.
 */
export const describeLogStoreContract = (test: TestApi, factory: StoreFactory<LogStore>) => {
  test.describe('LogStore contract', () => {
    const store = withFreshStore(test, factory);

    const all = async (runId: string, levels?: LogEntry['level'][]) => {
      const lines: LogEntry[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 100; page += 1) {
        const result = await store().query({ runId, levels, cursor, limit: 2 });
        assert.ok(result.items.length <= 2, 'a page never exceeds the limit');
        lines.push(...result.items);
        if (result.nextCursor === null) {
          return lines;
        }
        cursor = result.nextCursor;
      }
      throw new Error('query never returned a null nextCursor');
    };

    test.it('declares its capabilities, with pruneOlderThan when it has no native TTL', () => {
      const { scope, nativeTtl } = store().capabilities;
      assert.ok(scope === 'shared' || scope === 'instance', `scope is ${String(scope)}`);
      assert.equal(typeof nativeTtl, 'boolean');
      if (!nativeTtl) {
        assert.equal(typeof store().pruneOlderThan, 'function');
      }
    });

    test.it('stores a batch and returns it ordered by seq, fields round-tripped', async () => {
      const runId = testRunId();
      const at = new Date();
      await store().append([
        entry(runId, 2, { level: 'warn', message: 'second', timestamp: at }),
        entry(runId, 1, {
          level: 'error',
          message: 'first',
          context: { attempt: 2, nested: { ids: [1, 2] } },
          source: 'host-logger',
        }),
      ]);
      const result = await store().query({ runId, limit: 10 });
      assert.equal(result.nextCursor, null);
      assert.deepEqual(
        result.items.map((line) => line.seq),
        [1, 2]
      );
      const [first, second] = result.items;
      assert.ok(first && second);
      assert.equal(first.runId, runId);
      assert.equal(first.level, 'error');
      assert.equal(first.message, 'first');
      assert.deepEqual(first.context, { attempt: 2, nested: { ids: [1, 2] } });
      assert.equal(first.source, 'host-logger');
      assert.equal(second.context, null);
      assertSameInstant(second.timestamp, at, 'timestamp');
    });

    test.it('pages through a run in seq order, and keeps runs apart', async () => {
      const runId = testRunId();
      const other = testRunId();
      await store().append([1, 2, 3, 4, 5].map((seq) => entry(runId, seq)));
      await store().append([entry(other, 1)]);
      assert.deepEqual(
        (await all(runId)).map((line) => line.seq),
        [1, 2, 3, 4, 5]
      );
      assert.deepEqual(
        (await all(other)).map((line) => line.seq),
        [1]
      );
    });

    test.it('filters by level', async () => {
      const runId = testRunId();
      await store().append([
        entry(runId, 1, { level: 'debug' }),
        entry(runId, 2, { level: 'info' }),
        entry(runId, 3, { level: 'warn' }),
        entry(runId, 4, { level: 'error' }),
      ]);
      assert.deepEqual(
        (await all(runId, ['warn', 'error'])).map((line) => line.seq),
        [3, 4]
      );
    });

    test.it('filters by source (job-runs v0.6.0)', async () => {
      const runId = testRunId();
      await store().append([
        entry(runId, 1, { source: 'job' }),
        entry(runId, 2, { source: 'strapi' }),
        entry(runId, 3, { source: 'host-logger' }),
        entry(runId, 4, { source: 'strapi', level: 'warn' }),
      ]);
      const page = await store().query({ runId, sources: ['strapi'], limit: 10 });
      assert.deepEqual(
        page.items.map((line) => line.seq),
        [2, 4]
      );
      const both = await store().query({ runId, sources: ['strapi'], levels: ['warn'], limit: 10 });
      assert.deepEqual(
        both.items.map((line) => line.seq),
        [4]
      );
    });

    test.it('rejects a cursor it did not issue, with code invalid-cursor', async () => {
      await assert.rejects(
        store().query({ runId: testRunId(), cursor: 'not-a-cursor!!', limit: 10 }),
        (error: unknown) => (error as { code?: unknown }).code === 'invalid-cursor'
      );
    });

    test.it('counts the lines of a run (when it has count)', async () => {
      const { count } = store();
      if (!count) return;
      const runId = testRunId();
      await store().append([entry(runId, 1), entry(runId, 2), entry(testRunId(), 1)]);
      assert.equal(await count.call(store(), runId), 2);
      assert.equal(await count.call(store(), testRunId()), 0);
    });

    test.it('rejects a line whose runId and seq already exist', async () => {
      const runId = testRunId();
      await store().append([entry(runId, 1)]);
      await assert.rejects(store().append([entry(runId, 1, { message: 'again' })]));
      const lines = await all(runId);
      assert.equal(lines.length, 1);
      assert.equal(lines[0]?.message, 'line 1');
    });

    test.it('treats an empty append and an empty delete as no-ops', async () => {
      await store().append([]);
      await store().deleteByRunIds([]);
    });

    test.it('deletes the lines of the given runs only', async () => {
      const gone = testRunId();
      const kept = testRunId();
      await store().append([entry(gone, 1), entry(gone, 2), entry(kept, 1)]);
      await store().deleteByRunIds([gone]);
      assert.deepEqual(await all(gone), []);
      assert.equal((await all(kept)).length, 1);
    });

    test.it('prunes lines older than the cutoff (when it has pruneOlderThan)', async () => {
      const prune = store().pruneOlderThan?.bind(store());
      if (!prune) {
        return;
      }
      const runId = testRunId();
      await store().append([
        entry(runId, 1, { timestamp: new Date('2020-01-01T00:00:00Z') }),
        entry(runId, 2, { timestamp: new Date('2020-06-01T00:00:00Z') }),
        entry(runId, 3),
      ]);
      assert.equal(await prune(new Date('2021-01-01T00:00:00Z')), 2);
      assert.deepEqual(
        (await all(runId)).map((line) => line.seq),
        [3]
      );
      assert.equal(await prune(new Date('2021-01-01T00:00:00Z')), 0);
    });
  });
};
