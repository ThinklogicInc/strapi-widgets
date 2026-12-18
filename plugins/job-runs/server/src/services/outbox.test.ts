import type { Core } from '@strapi/strapi';
import type { RunPatch, RunStatus, RunStore } from '@thinklogicinc/job-runs-provider-kit';
import { describe, expect, it, vi } from 'vitest';

import config from '../config';
import type { JobRunEvent } from '../jobs/types';
import createEvents from './events';
import createOutbox, { type EventBase, eventsFor, route } from './outbox';

/** The real outbox over a small fake database (see runner.test.ts). */
const setup = (notifications: Record<string, unknown>, settings: Record<string, unknown> = {}) => {
  const values: Record<string, unknown> = { ...config.default, notifications, ...settings };
  const jobState = new Map<string, { lastOutcome: string | null; consecutiveFailures: number }>();
  const rows: Array<Record<string, unknown>> = [];
  const emitted: JobRunEvent[] = [];
  const failInsert = { on: false };
  const trx = () => ({
    insert: (row: Record<string, unknown>) => ({
      onConflict: () => ({
        merge: async () => {
          jobState.set(String(row.job_name), {
            lastOutcome: row.last_outcome as string | null,
            consecutiveFailures: Number(row.consecutive_failures),
          });
        },
      }),
    }),
  });
  const services: Record<string, unknown> = {};
  const strapi = {
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    eventHub: { emit: async (_type: string, event: JobRunEvent) => void emitted.push(event) },
    config: { get: () => 'test-app' },
    db: {
      dialect: { client: 'sqlite' },
      connection: { raw: async () => [{ now: new Date().toISOString() }] },
      transaction: async (cb: (args: { trx: unknown }) => unknown) => {
        // Rolled back on error: a copy of the state is restored, like a real transaction.
        const savedState = new Map(jobState);
        const savedRows = rows.length;
        try {
          return await cb({ trx });
        } catch (error) {
          jobState.clear();
          for (const [k, v] of savedState) jobState.set(k, v);
          rows.length = savedRows;
          throw error;
        }
      },
      query: (uid: string) =>
        uid === 'plugin::job-runs.job-state'
          ? {
              findOne: async ({ where }: { where: { jobName: string } }) =>
                jobState.get(where.jobName) ?? null,
            }
          : {
              createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
                if (failInsert.on) throw new Error('outbox insert failed');
                rows.push(...data);
              },
            },
    },
    plugin: () => ({ config: (key: string) => values[key], service: (n: string) => services[n] }),
  } as unknown as Core.Strapi;
  services.events = createEvents({ strapi });
  const outbox = createOutbox({ strapi });
  const runs = new Map<string, RunPatch>();
  const store = {
    update: async (runId: string, patch: RunPatch) => void runs.set(runId, patch),
  } as unknown as RunStore;
  let n = 0;
  const finish = async (status: RunStatus, jobName = 'nightly-report') => {
    n += 1;
    const runId = `run-${n}`;
    const base: EventBase = {
      runId,
      jobName,
      status,
      trigger: 'schedule',
      instance: 'test',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 5,
      summary: null,
      error: status === 'failed' ? { name: 'Error', message: 'boom' } : null,
      adminUrl: null,
    };
    await outbox.finishRun({ store, runId, patch: { status }, status, base });
    await new Promise((resolve) => setImmediate(resolve));
    return runId;
  };
  return { outbox, rows, emitted, jobState, runs, finish, failInsert, strapi };
};

const notifiers = { 'dev-log': { provider: 'log' }, 'ops-chat': { provider: 'log' } };
const failures = {
  name: 'failures',
  events: ['job-runs.run.failed', 'job-runs.run.recovered'],
  jobs: ['nightly-report'],
  notifiers: ['dev-log'],
};

describe('outbox (spec §19.5, §19.6)', () => {
  it('maps run outcomes to events, with recovered only after a failure', () => {
    expect(eventsFor('failed', null)).toEqual(['job-runs.run.failed']);
    expect(eventsFor('succeeded', 'succeeded')).toEqual(['job-runs.run.succeeded']);
    expect(eventsFor('succeeded', 'failed')).toEqual([
      'job-runs.run.succeeded',
      'job-runs.run.recovered',
    ]);
    expect(eventsFor('interrupted', 'failed')).toEqual(['job-runs.run.interrupted']);
    expect(eventsFor('skipped', 'failed')).toEqual([]);
  });

  it('sends nothing with notifications enabled but no rules', async () => {
    const { rows, finish, emitted } = setup({ enabled: true, notifiers, rules: [] });
    await finish('failed');
    expect(rows).toEqual([]);
    expect(emitted.map((e) => e.type)).toEqual(['job-runs.run.failed']); // events still go out
  });

  it('sends nothing while notifications are off, whatever the rules', async () => {
    const { rows, finish } = setup({ enabled: false, notifiers, rules: [failures] });
    await finish('failed');
    expect(rows).toEqual([]);
  });

  it('on-change: one failure for five in a row, then one recovery because the rule lists it', async () => {
    const { rows, finish, jobState } = setup({ enabled: true, notifiers, rules: [failures] });
    for (let i = 0; i < 5; i += 1) await finish('failed');
    expect(jobState.get('nightly-report')).toEqual({
      lastOutcome: 'failed',
      consecutiveFailures: 5,
    });
    await finish('succeeded');
    await finish('succeeded');
    expect(rows.map((r) => (r.event as JobRunEvent).type)).toEqual([
      'job-runs.run.failed',
      'job-runs.run.recovered',
    ]);
    expect(rows[0]).toMatchObject({
      notifier: 'dev-log',
      rule: 'failures',
      status: 'pending',
      attempts: 0,
    });
    expect(rows[0]?.notificationId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('never sends recovered unless a rule lists it', async () => {
    const { rows, finish } = setup({
      enabled: true,
      notifiers,
      rules: [{ ...failures, events: ['job-runs.run.failed'] }],
    });
    await finish('failed');
    await finish('succeeded');
    expect(rows.map((r) => (r.event as JobRunEvent).type)).toEqual(['job-runs.run.failed']);
  });

  it('every: each matching event is sent', async () => {
    const { rows, finish } = setup({
      enabled: true,
      notifiers,
      rules: [{ ...failures, policy: 'every' }],
    });
    for (let i = 0; i < 3; i += 1) await finish('failed');
    expect(rows).toHaveLength(3);
  });

  it('routes by job name or "*", and once per notifier however many rules match', async () => {
    const { rows, finish } = setup({
      enabled: true,
      notifiers,
      rules: [
        {
          name: 'all-jobs',
          events: ['job-runs.run.failed'],
          jobs: '*',
          notifiers: ['dev-log', 'ops-chat'],
        },
        {
          name: 'nightly',
          events: ['job-runs.run.failed'],
          jobs: ['nightly-report'],
          notifiers: ['dev-log'],
        },
      ],
    });
    await finish('failed', 'nightly-report');
    await finish('failed', 'other-job');
    expect(rows.map((r) => [(r.event as JobRunEvent).subject, r.notifier, r.rule])).toEqual([
      ['nightly-report', 'dev-log', 'all-jobs'],
      ['nightly-report', 'ops-chat', 'all-jobs'],
      ['other-job', 'dev-log', 'all-jobs'],
      ['other-job', 'ops-chat', 'all-jobs'],
    ]);
  });

  it('writes the run, its job state and its notifications together, or none of them', async () => {
    const { rows, finish, failInsert, jobState, emitted, strapi } = setup({
      enabled: true,
      notifiers,
      rules: [failures],
    });
    failInsert.on = true;
    await finish('failed');
    expect(rows).toEqual([]);
    expect(jobState.size).toBe(0);
    expect(emitted).toEqual([]); // nothing went out for a run that wasn't saved
    expect(strapi.log.warn).toHaveBeenCalledWith(
      "[job-runs] couldn't save the result of run run-1: Error: outbox insert failed"
    );
  });

  it('publishes timed-out with the streak it would have, without recording it', async () => {
    const { outbox, jobState, emitted } = setup({ enabled: false });
    const base = {
      runId: 'r1',
      jobName: 'slow-job',
      status: 'running' as const,
      trigger: 'api' as const,
      instance: 'test',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
      summary: null,
      error: { name: 'TimeoutError', message: 'too slow' },
      adminUrl: null,
    };
    await outbox.publish('job-runs.run.timed-out', base, 'peek-failure');
    await outbox.publish('job-runs.run.abandoned', { ...base, runId: 'r2' }, 'record-failure');
    await new Promise((resolve) => setImmediate(resolve));
    expect(emitted.map((e) => [e.type, e.data.consecutiveFailures])).toEqual([
      ['job-runs.run.timed-out', 1],
      ['job-runs.run.abandoned', 1],
    ]);
    expect(jobState.get('slow-job')).toEqual({ lastOutcome: 'failed', consecutiveFailures: 1 });
  });

  it('uses notifications.source for events when set', async () => {
    const { finish, emitted } = setup({ enabled: false, source: 'strapi://my-app/job-runs' });
    await finish('succeeded');
    expect(emitted[0]?.source).toBe('strapi://my-app/job-runs');
  });

  it('route() itself: off means nothing', () => {
    const event = { type: 'job-runs.run.failed', subject: 'x' } as JobRunEvent;
    expect(
      route(
        { ...config.default.notifications, enabled: false, rules: [failures] } as never,
        event,
        null
      )
    ).toEqual([]);
  });
});
