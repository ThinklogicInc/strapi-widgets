import assert from 'node:assert/strict';

import type { RunStore } from '../contracts.js';
import type { NewRun, Run, RunStatus } from '../types.js';
import {
  assertRecent,
  assertSameInstant,
  type StoreFactory,
  sleep,
  type TestApi,
  testRunId,
  withFreshStore,
} from './harness.js';

const newRun = (overrides: Partial<NewRun> = {}): NewRun => ({
  runId: testRunId(),
  jobName: 'sync-products',
  status: 'running',
  trigger: 'schedule',
  triggeredBy: null,
  instance: 'test-instance',
  ...overrides,
});

const mustGet = async (store: RunStore, runId: string): Promise<Run> => {
  const run = await store.get(runId);
  assert.ok(run, `run ${runId} should exist`);
  return run;
};

/**
 * The `RunStore` conformance suite (spec §3.4). Every run store, built-in or add-on, must pass it
 * against a real backend (ADR-0009). One test waits about 1.5 seconds (`findStale`).
 *
 * ```ts
 * import { afterEach, beforeEach, describe, it } from 'vitest';
 * import { describeRunStoreContract } from '@thinklogicinc/job-runs-provider-kit/conformance';
 *
 * describeRunStoreContract({ describe, it, beforeEach, afterEach }, async () => ({
 *   store: await createMyStore(),
 *   cleanup: async () => dropMyTestData(),
 * }));
 * ```
 */
export const describeRunStoreContract = (test: TestApi, factory: StoreFactory<RunStore>) => {
  test.describe('RunStore contract', () => {
    const store = withFreshStore(test, factory);

    /** Creates a run, then finishes it with `status` (unless it stays `running`). */
    const seed = async (overrides: Partial<NewRun> = {}, status: RunStatus = 'succeeded') => {
      const run = newRun(overrides);
      await store().create(run);
      if (status !== 'running') {
        await store().update(run.runId, { status, finishedAt: new Date(), durationMs: 5 });
      }
      return run.runId;
    };

    test.it('declares its capabilities', () => {
      const { scope, nativeTtl } = store().capabilities;
      assert.ok(scope === 'shared' || scope === 'instance', `scope is ${String(scope)}`);
      assert.equal(typeof nativeTtl, 'boolean');
    });

    test.it('creates a run, setting startedAt and heartbeatAt itself', async () => {
      const input = newRun({ trigger: 'manual', triggeredBy: 7 });
      await store().create(input);
      const run = await mustGet(store(), input.runId);
      assert.equal(run.runId, input.runId);
      assert.equal(run.jobName, input.jobName);
      assert.equal(run.status, 'running');
      assert.equal(run.trigger, 'manual');
      assert.equal(run.triggeredBy, 7);
      assert.equal(run.instance, input.instance);
      assertRecent(run.startedAt, 'startedAt');
      assertRecent(run.heartbeatAt, 'heartbeatAt');
      for (const field of [
        'finishedAt',
        'timedOutAt',
        'durationMs',
        'summary',
        'data',
        'error',
      ] as const) {
        assert.equal(run[field], null, `${field} should start as null`);
      }
    });

    test.it('returns null for an unknown run', async () => {
      assert.equal(await store().get(testRunId()), null);
    });

    test.it('rejects a second run with the same runId', async () => {
      const input = newRun();
      await store().create(input);
      await assert.rejects(store().create({ ...input, jobName: 'other-job' }));
      assert.equal((await mustGet(store(), input.runId)).jobName, input.jobName);
    });

    test.it('updates only the fields in the patch, with JSON round-tripped', async () => {
      const input = newRun();
      await store().create(input);
      const finishedAt = new Date();
      await store().update(input.runId, {
        status: 'failed',
        finishedAt,
        durationMs: 1234,
        error: { name: 'TypeError', message: 'boom', stack: 'TypeError: boom\n    at job' },
        data: { imported: 3, nested: { ok: true, list: [1, 'two'] } },
      });
      const run = await mustGet(store(), input.runId);
      assert.equal(run.status, 'failed');
      assertSameInstant(run.finishedAt, finishedAt, 'finishedAt');
      assert.equal(run.durationMs, 1234);
      assert.deepEqual(run.error, {
        name: 'TypeError',
        message: 'boom',
        stack: 'TypeError: boom\n    at job',
      });
      assert.deepEqual(run.data, { imported: 3, nested: { ok: true, list: [1, 'two'] } });
      assert.equal(run.summary, null, 'summary was not in the patch');
      assert.equal(run.timedOutAt, null, 'timedOutAt was not in the patch');

      await store().update(input.runId, { summary: 'Imported 3 products' });
      const again = await mustGet(store(), input.runId);
      assert.equal(again.summary, 'Imported 3 products');
      assert.equal(again.status, 'failed', 'status kept');
    });

    test.it('treats update and heartbeat of an unknown run as a no-op', async () => {
      const unknown = testRunId();
      await store().update(unknown, { status: 'succeeded' });
      await store().heartbeat(unknown);
      assert.equal(await store().get(unknown), null);
    });

    test.it('moves heartbeatAt forward and leaves the rest alone', async () => {
      const input = newRun();
      await store().create(input);
      const before = await mustGet(store(), input.runId);
      await sleep(20);
      await store().heartbeat(input.runId);
      const after = await mustGet(store(), input.runId);
      assert.ok(after.heartbeatAt.getTime() >= before.heartbeatAt.getTime());
      assert.equal(after.startedAt.getTime(), before.startedAt.getTime());
      assert.equal(after.status, 'running');
    });

    test.it('lists one job newest first, with cursor pages that cover every run once', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i += 1) {
        ids.push(await seed({ jobName: 'job-a' }));
      }
      await seed({ jobName: 'job-b' });
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page += 1) {
        const result = await store().list({ jobName: 'job-a', limit: 2, cursor });
        assert.ok(result.items.length <= 2, 'a page never exceeds the limit');
        seen.push(...result.items.map((run) => run.runId));
        if (result.nextCursor === null) {
          break;
        }
        cursor = result.nextCursor;
      }
      assert.deepEqual(seen, [...ids].reverse(), 'newest first, every run exactly once');
    });

    test.it('rejects a cursor it did not issue, with code invalid-cursor', async () => {
      await assert.rejects(
        store().list({ jobName: 'job-a', cursor: 'not-a-cursor!!', limit: 10 }),
        (error: unknown) => (error as { code?: unknown }).code === 'invalid-cursor'
      );
    });

    test.it('filters a list by status', async () => {
      const failed = await seed({ jobName: 'job-a' }, 'failed');
      await seed({ jobName: 'job-a' }, 'succeeded');
      const result = await store().list({ jobName: 'job-a', status: 'failed', limit: 10 });
      assert.deepEqual(
        result.items.map((run) => run.runId),
        [failed]
      );
      assert.equal(result.nextCursor, null);
    });

    test.it('returns the latest run of each job, and nothing for jobs without runs', async () => {
      await seed({ jobName: 'job-a' });
      const latestA = await seed({ jobName: 'job-a' }, 'running');
      const latestB = await seed({ jobName: 'job-b' }, 'failed');
      const latest = await store().latestByJob(['job-a', 'job-b', 'job-c']);
      assert.equal(latest.get('job-a')?.runId, latestA);
      assert.equal(latest.get('job-b')?.runId, latestB);
      assert.equal(latest.has('job-c'), false);
      assert.equal((await store().latestByJob([])).size, 0);
    });

    test.it(
      'finds running runs whose heartbeat is older than the threshold',
      async () => {
        const stale = await seed({ jobName: 'job-a' }, 'running');
        await seed({ jobName: 'job-a' }, 'failed');
        await sleep(1500);
        const fresh = await seed({ jobName: 'job-a' }, 'running');
        const found = (await store().findStale(1000)).map((run) => run.runId);
        assert.ok(found.includes(stale), 'the old running run is stale');
        assert.ok(!found.includes(fresh), 'a fresh heartbeat is not stale');
        assert.equal(found.length, 1, 'finished runs are never stale');
        assert.deepEqual(await store().findStale(60_000), []);
      },
      10_000
    );

    test.it('prunes finished runs beyond maxRuns per job, keeping the newest', async () => {
      const a = [await seed({ jobName: 'job-a' }), await seed({ jobName: 'job-a' })];
      const a3 = await seed({ jobName: 'job-a' });
      const a4 = await seed({ jobName: 'job-a' });
      const running = await seed({ jobName: 'job-a' }, 'running');
      const b = [await seed({ jobName: 'job-b' }), await seed({ jobName: 'job-b' })];
      const result = await store().prune({
        defaults: { maxRuns: 2 },
        perJob: { 'job-b': { maxRuns: 5 } },
      });
      assert.deepEqual([...result.deletedRunIds].sort(), [...a].sort());
      for (const id of a) {
        assert.equal(await store().get(id), null, 'pruned');
      }
      for (const id of [a3, a4, running, ...b]) {
        assert.ok(await store().get(id), `${id} kept`);
      }
    });

    test.it('keeps runs younger than days, and never prunes running runs', async () => {
      const running = await seed({ jobName: 'job-a' }, 'running');
      const recent = await seed({ jobName: 'job-a' });
      const byAge = await store().prune({ defaults: { days: 1 }, perJob: {} });
      assert.deepEqual(byAge.deletedRunIds, [], 'nothing is older than a day');
      const byCount = await store().prune({ defaults: { maxRuns: 0 }, perJob: {} });
      assert.deepEqual(byCount.deletedRunIds, [recent], 'maxRuns 0 removes every finished run');
      assert.ok(await store().get(running), 'the running run is kept');
    });
  });
};
