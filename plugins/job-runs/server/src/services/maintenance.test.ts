import type { Core } from '@strapi/strapi';
import type { LogStore, Run, RunPatch, RunStore } from '@thinklogicinc/job-runs-provider-kit';
import { describe, expect, it, vi } from 'vitest';

import config from '../config';
import type { JobDefinition } from '../jobs/types';
import createMaintenance, {
  ABANDONED_ERROR,
  leftoverCutoff,
  MAINTENANCE_JOB,
  retentionPolicy,
} from './maintenance';

const DAY = 86_400_000;

const staleRun = (overrides: Partial<Run> = {}): Run => ({
  runId: '01STALE0000000000000000001',
  jobName: 'nightly-report',
  status: 'running',
  trigger: 'schedule',
  triggeredBy: null,
  instance: 'strapi-b',
  startedAt: new Date('2026-12-01T10:00:00Z'),
  finishedAt: null,
  heartbeatAt: new Date('2026-12-01T10:00:30Z'),
  timedOutAt: null,
  durationMs: null,
  summary: null,
  data: null,
  error: null,
  ...overrides,
});

const setup = ({
  settings = {},
  deleted = [] as string[],
  stale = [] as Run[],
  nativeTtl = false,
  jobs = [] as JobDefinition[],
} = {}) => {
  const values: Record<string, unknown> = { ...config.default, ...settings };
  const updates: Array<[string, RunPatch]> = [];
  const deletedBatches: string[][] = [];
  const pruneOlderThan = vi.fn(async () => 4);
  const runStore = {
    prune: vi.fn(async () => ({ deletedRunIds: deleted })),
    findStale: vi.fn(async () => stale),
    update: async (runId: string, patch: RunPatch) => {
      updates.push([runId, patch]);
      const run = stale.find((r) => r.runId === runId);
      if (run) Object.assign(run, patch);
    },
    list: async () => ({ items: [], nextCursor: null }),
  } as unknown as RunStore;
  const logStore = {
    capabilities: { scope: 'shared', nativeTtl },
    deleteByRunIds: async (ids: string[]) => void deletedBatches.push(ids),
    pruneOlderThan,
  } as unknown as LogStore;
  const emitted: Array<[string, Record<string, unknown>]> = [];
  const services: Record<string, unknown> = {
    stores: { runStore: () => runStore, logStore: () => logStore },
    registry: { list: () => jobs },
    outbox: {
      publish: async (type: string, data: Record<string, unknown>, effect: string) =>
        void emitted.push([type, { ...data, effect }]),
    },
  };
  const pruned: unknown[] = [];
  const strapi = {
    db: {
      dialect: { client: 'sqlite' },
      connection: { raw: async () => [{ now: new Date().toISOString() }] },
      query: () => ({
        deleteMany: async ({ where }: { where: unknown }) => {
          pruned.push(where);
          return { count: 1 };
        },
      }),
    },
    plugin: () => ({ config: (key: string) => values[key], service: (n: string) => services[n] }),
  } as unknown as Core.Strapi;
  return {
    maintenance: createMaintenance({ strapi }),
    runStore,
    updates,
    deletedBatches,
    pruneOlderThan,
    emitted,
  };
};

const ctx = () => ({
  signal: new AbortController().signal,
  setData: vi.fn(),
  setSummary: vi.fn(),
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});

describe('maintenance (spec §10.1)', () => {
  it('is an internal hourly singleton job with its own retention', () => {
    const { maintenance } = setup();
    expect(maintenance.definition()).toMatchObject({
      name: MAINTENANCE_JOB,
      schedule: '0 0 * * * *',
      singleton: true,
      retention: { days: 7, maxRuns: 200 },
    });
    expect(
      setup({ settings: { maintenance: { schedule: '0 30 3 * * *' } } }).maintenance.definition()
        .schedule
    ).toBe('0 30 3 * * *');
  });

  it('builds the retention policy from the config default and each job', () => {
    const jobs = [
      { name: 'a', run: async () => {} },
      { name: 'b', retention: { maxRuns: 10 }, run: async () => {} },
    ] as JobDefinition[];
    expect(retentionPolicy({ days: 30, maxRuns: 500 }, jobs)).toEqual({
      defaults: { days: 30, maxRuns: 500 },
      perJob: { b: { maxRuns: 10 } },
    });
  });

  it('works out the leftover-log cutoff from the longest days, or not at all without days', () => {
    const now = new Date('2026-12-31T00:00:00Z');
    expect(
      leftoverCutoff({ defaults: { days: 30 }, perJob: { b: { days: 90 } } }, now)?.toISOString()
    ).toBe(new Date(now.getTime() - 91 * DAY).toISOString());
    expect(
      leftoverCutoff({ defaults: { days: 30 }, perJob: { b: { maxRuns: 5 } } }, now)
    ).toBeNull();
    expect(leftoverCutoff({ defaults: {}, perJob: {} }, now)).toBeNull();
  });

  it('deletes the pruned runs’ log lines in batches of 500, then leftover lines', async () => {
    const deleted = Array.from({ length: 1200 }, (_, i) => `run-${i}`);
    const { maintenance, deletedBatches, pruneOlderThan, runStore } = setup({ deleted });
    const c = ctx();
    const result = await maintenance.run(c);
    expect(runStore.prune).toHaveBeenCalledWith({
      defaults: { days: 30, maxRuns: 500 },
      perJob: {},
    });
    expect(deletedBatches.map((b) => b.length)).toEqual([500, 500, 200]);
    expect(pruneOlderThan).toHaveBeenCalledOnce();
    expect(result).toEqual({
      deletedRuns: 1200,
      prunedNotifications: 2,
      leftoverLogLines: 4,
      abandoned: 0,
      markedFailed: 0,
    });
    expect(c.setSummary).toHaveBeenCalledWith(
      'Deleted 1200 runs and 4 leftover log lines, 2 old notifications'
    );
  });

  it('leaves leftover lines to a log store that expires data itself', async () => {
    const { maintenance, pruneOlderThan } = setup({ nativeTtl: true });
    expect((await maintenance.run(ctx())).leftoverLogLines).toBeNull();
    expect(pruneOlderThan).not.toHaveBeenCalled();
  });

  it('looks for abandoned runs after afterIntervals heartbeats, by the store', async () => {
    const { maintenance, runStore } = setup({
      settings: { heartbeatIntervalMs: 10_000, abandoned: { afterIntervals: 4 } },
    });
    await maintenance.run(ctx());
    expect(runStore.findStale).toHaveBeenCalledWith(40_000);
  });

  it('reports an abandoned run once: an AbandonedError, still running, and one event', async () => {
    const run = staleRun();
    const { maintenance, updates, emitted } = setup({ stale: [run] });
    const c = ctx();
    expect((await maintenance.run(c)).abandoned).toBe(1);
    expect(updates).toEqual([
      [
        run.runId,
        {
          error: {
            name: ABANDONED_ERROR,
            message: 'no heartbeat since 2026-12-01T10:00:30.000Z from instance strapi-b',
          },
        },
      ],
    ]);
    expect(emitted).toEqual([
      [
        'job-runs.run.abandoned',
        expect.objectContaining({
          runId: run.runId,
          status: 'running',
          finishedAt: null,
          error: expect.objectContaining({ name: ABANDONED_ERROR }),
          effect: 'none',
        }),
      ],
    ]);
    expect(c.setSummary).toHaveBeenCalledWith(
      'Deleted 0 runs and 4 leftover log lines, 2 old notifications; 1 abandoned run'
    );

    // The next pass finds it stale again, but it's been reported (ADR-0010 B31).
    expect((await maintenance.run(ctx())).abandoned).toBe(0);
    expect(emitted).toHaveLength(1);
  });

  it('with markFailed, sets the abandoned run to failed and records it as a failure for the job', async () => {
    const run = staleRun();
    const { maintenance, updates, emitted } = setup({
      stale: [run],
      settings: { abandoned: { markFailed: true } },
    });
    const result = await maintenance.run(ctx());
    expect(result.markedFailed).toBe(1);
    expect(updates[0]?.[1]).toMatchObject({
      status: 'failed',
      error: { name: ABANDONED_ERROR },
      finishedAt: expect.any(Date),
      durationMs: expect.any(Number),
    });
    expect(emitted[0]?.[1]).toMatchObject({ status: 'failed', effect: 'record-failure' });
  });

  it('throws when a store fails, so the maintenance run is recorded as failed', async () => {
    const { maintenance, runStore } = setup();
    vi.mocked(runStore.prune).mockRejectedValueOnce(new Error('database is down'));
    await expect(maintenance.run(ctx())).rejects.toThrow('database is down');
  });
});
