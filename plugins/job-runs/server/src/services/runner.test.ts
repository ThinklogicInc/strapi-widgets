import type { Core } from '@strapi/strapi';
import type {
  LockHandle,
  LockProvider,
  LogEntry,
  LogStore,
  NewRun,
  RunPatch,
  RunStore,
} from '@thinklogicinc/job-runs-provider-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';

import config from '../config';
import type { JobDefinition, JobRegistry, JobRunEvent, JobRunner } from '../jobs/types';
import { CAPTURED } from '../runtime/log-transport';
import { getCurrentRun } from '../runtime/run-context';
import { isUlid } from '../runtime/ulid';
import createEvents from './events';
import createOutbox from './outbox';
import createRegistry from './registry';
import createRunner from './runner';

type Row = NewRun & RunPatch & { heartbeats: number };

/** A run store that keeps rows in memory and can be made to fail or hang. */
const fakeRunStore = () => {
  const rows = new Map<string, Row>();
  const behaviour = { fail: false, hang: false };
  const call = async <T>(work: () => T): Promise<T> => {
    if (behaviour.hang) return new Promise<T>(() => {});
    if (behaviour.fail) throw new Error('database is down');
    return work();
  };
  const store = {
    capabilities: { scope: 'shared', nativeTtl: false },
    create: (run: NewRun) => call(() => void rows.set(run.runId, { ...run, heartbeats: 0 })),
    update: (runId: string, patch: RunPatch) =>
      call(() => {
        const row = rows.get(runId);
        if (row) Object.assign(row, patch);
      }),
    heartbeat: (runId: string) =>
      call(() => {
        const row = rows.get(runId);
        if (row) row.heartbeats += 1;
      }),
    // Newest first: rows are kept in creation order.
    list: ({ jobName, limit }: { jobName: string; limit: number }) =>
      call(() => ({
        items: [...rows.values()]
          .filter((r) => r.jobName === jobName)
          .reverse()
          .slice(0, limit),
        nextCursor: null,
      })),
  } as unknown as RunStore;
  return { store, rows, behaviour };
};

/**
 * A lock provider the tests steer: `mode` decides what the next `tryAcquire` does. Every handle
 * is kept, with a `fireLost()` to simulate a lost lock.
 */
const fakeLock = () => {
  const control = {
    mode: 'free' as 'free' | 'held' | 'capacity' | 'fail' | 'hang' | 'late',
    /** Resolves a `late` acquire after the runner gave up. */
    deliverLate: () => {},
    releaseFails: false,
    acquires: [] as Array<{ key: string; ttlMs: number }>,
    handles: [] as Array<LockHandle & { released: number; fireLost(): void }>,
  };
  const handle = () => {
    const controller = new AbortController();
    const h = {
      lost: controller.signal,
      released: 0,
      fireLost: () => controller.abort(new Error('connection dropped')),
      release: async () => {
        h.released += 1;
        if (control.releaseFails) throw new Error('unlock failed');
      },
    };
    control.handles.push(h);
    return h;
  };
  const provider: LockProvider = {
    capabilities: { releasedOnCrash: true },
    tryAcquire: async (key, { ttlMs }) => {
      control.acquires.push({ key, ttlMs });
      switch (control.mode) {
        case 'held':
          return null;
        case 'capacity':
          throw Object.assign(new Error('cap reached'), { code: 'lock-capacity' });
        case 'fail':
          throw new Error('database is down');
        case 'hang':
          return new Promise<never>(() => {});
        case 'late':
          return new Promise<LockHandle>((resolve) => {
            control.deliverLate = () => resolve(handle());
          });
        default:
          return handle();
      }
    },
  };
  return { provider, control };
};

/** A log store that keeps every batch it was given, and can be made to fail. */
const fakeLogStore = () => {
  const batches: LogEntry[][] = [];
  const logBehaviour = { fail: false };
  const store = {
    capabilities: { scope: 'shared', nativeTtl: false },
    append: async (entries: LogEntry[]) => {
      if (logBehaviour.fail) throw new Error('log store is down');
      batches.push(entries);
    },
  } as unknown as LogStore;
  return { store, batches, logBehaviour };
};

const setup = (overrides: Record<string, unknown> = {}) => {
  const settings: Record<string, unknown> = { ...config.default, ...overrides };
  const { store, rows, behaviour } = fakeRunStore();
  const { provider: lockProvider, control: lock } = fakeLock();
  const { store: logStore, batches, logBehaviour } = fakeLogStore();
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const events: JobRunEvent[] = [];
  const emit = vi.fn(async (_type: string, event: JobRunEvent) => {
    events.push(event);
  });
  const services: Record<string, unknown> = {
    scheduler: { register: () => {} }, // covered in scheduler.test.ts
    stores: { runStore: () => store, logStore: () => logStore },
    // Ready, so singleton jobs registered in tests are checked; the checks are in lock.test.ts.
    lock: {
      provider: () => lockProvider,
      // The counting itself is tested in lock.test.ts.
      tryAcquire: (key: string, opts: { ttlMs: number }) => lockProvider.tryAcquire(key, opts),
      ready: () => true,
      checkJobs: async () => {},
    },
  };
  // The real outbox runs over this small database: a transaction that calls back, the job state
  // (read through the query engine, upserted through the transaction), and outbox inserts.
  const jobState = new Map<string, { lastOutcome: string | null; consecutiveFailures: number }>();
  const outboxRows: Array<Record<string, unknown>> = [];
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
  const db = {
    transaction: async (cb: (args: { trx: unknown }) => unknown) => cb({ trx }),
    query: (uid: string) =>
      uid === 'plugin::job-runs.job-state'
        ? {
            findOne: async ({ where }: { where: { jobName: string } }) =>
              jobState.get(where.jobName) ?? null,
          }
        : {
            createMany: async ({ data }: { data: Array<Record<string, unknown>> }) =>
              void outboxRows.push(...data),
          },
  };
  const strapi = {
    log,
    db,
    eventHub: { emit },
    config: { get: (key: string) => (key === 'info.name' ? 'test-app' : undefined) },
    plugin: (id: string) => {
      expect(id).toBe('job-runs');
      return { config: (key: string) => settings[key], service: (name: string) => services[name] };
    },
  } as unknown as Core.Strapi;
  services.events = createEvents({ strapi });
  services.outbox = createOutbox({ strapi });
  services.registry = createRegistry({ strapi });
  const runner = createRunner({ strapi });
  services.runner = runner;
  const registry = services.registry as JobRegistry;
  const register = (job: Partial<JobDefinition> & Pick<JobDefinition, 'run'>) =>
    registry.register({ name: 'test-job', ...job });
  const row = (runId: string) => rows.get(runId) as Row;
  /** Every stored line, in the order the batches were saved. */
  const lines = () => batches.flat();
  return {
    runner,
    register,
    rows,
    row,
    log,
    behaviour,
    events,
    emit,
    lock,
    batches,
    lines,
    logBehaviour,
    jobState,
    outboxRows,
  };
};

const loggedText = (log: { [k: string]: ReturnType<typeof vi.fn> }) =>
  JSON.stringify(Object.values(log).map((fn) => fn.mock.calls));

afterEach(() => {
  vi.useRealTimers();
});

describe('runner (spec §6)', () => {
  it('records a successful run with its data and summary', async () => {
    const { runner, register, row } = setup();
    register({
      run: async (ctx) => {
        ctx.setData({ rows: 10 });
        ctx.setData({ files: 2 });
        ctx.setSummary('Imported 10 rows\nfrom 2 files');
      },
    });

    const result = await runner.run('test-job', { trigger: 'api' });

    expect(result).toEqual({ ran: true, runId: expect.any(String), status: 'succeeded' });
    if (!result.ran) throw new Error('expected a run');
    expect(isUlid(result.runId)).toBe(true);
    expect(row(result.runId)).toMatchObject({
      jobName: 'test-job',
      status: 'succeeded',
      trigger: 'api',
      triggeredBy: null,
      instance: expect.any(String),
      finishedAt: expect.any(Date),
      durationMs: expect.any(Number),
      summary: 'Imported 10 rows from 2 files',
      data: { rows: 10, files: 2 },
      error: null,
    });
  });

  it('logs one structured info line when a run starts (spec §6)', async () => {
    const { runner, register, log } = setup();
    register({ run: async () => {} });

    const result = await runner.run('test-job', { trigger: 'manual', triggeredBy: 7 });
    if (!result.ran) throw new Error('expected a run');

    const started = log.info.mock.calls.filter(([message]) =>
      String(message).endsWith('started (manual)')
    );
    expect(started).toEqual([
      [
        `[job-runs] test-job ${result.runId}: started (manual)`,
        {
          jobRuns: {
            event: 'run.started',
            jobName: 'test-job',
            runId: result.runId,
            trigger: 'manual',
            instance: expect.any(String),
          },
        },
      ],
    ]);
    // Exactly these fields: they're frozen at 1.0, and the admin user's ID isn't one of them.
    expect(Object.keys(started[0]?.[1].jobRuns)).toEqual([
      'event',
      'jobName',
      'runId',
      'trigger',
      'instance',
    ]);
  });

  it("doesn't log the start line for a run that isn't started", async () => {
    const { runner, register, log, lock } = setup();
    register({ singleton: true, run: async () => {} });
    lock.mode = 'held';

    expect(await runner.run('test-job', { trigger: 'schedule' })).toEqual({
      ran: false,
      reason: 'locked',
    });
    expect(loggedText(log)).not.toContain('run.started');
  });

  it('records the run as running before the job starts', async () => {
    const { runner, register, rows } = setup();
    let seen: unknown;
    register({
      run: async (ctx) => {
        seen = rows.get(ctx.runId)?.status;
      },
    });
    await runner.run('test-job', { trigger: 'manual', triggeredBy: 7 });
    expect(seen).toBe('running');
    expect([...rows.values()][0]?.triggeredBy).toBe(7);
  });

  it('records a failure with sensitive values removed, and run() rethrows the same error', async () => {
    const { runner, register, row, rows, log } = setup();
    const thrown = new Error('login failed for token abc');
    register({
      run: async (ctx) => {
        ctx.setData({ apiKey: 'k', page: 3 });
        throw thrown;
      },
    });

    await expect(runner.run('test-job', { trigger: 'api' })).rejects.toBe(thrown);
    const [runId] = rows.keys();
    expect(row(runId)).toMatchObject({
      status: 'failed',
      data: { apiKey: '[REDACTED]', page: 3 },
      error: { name: 'Error', message: 'login failed for token abc' },
    });
    expect(row(runId).error).not.toHaveProperty('stack');
    expect(log.warn).toHaveBeenCalledWith(
      `[job-runs] test-job ${runId}: failed: Error: login failed for token abc`
    );
  });

  it('saves the stack trace only when the job sets captureStack', async () => {
    const { runner, register, row } = setup();
    register({ captureStack: true, run: async () => Promise.reject(new Error('boom')) });
    const started = await runner.start('test-job', { trigger: 'api' });
    if (!started.ran) throw new Error('expected a run');
    const outcome = await started.done;
    expect(outcome.status).toBe('failed');
    expect(row(started.runId).error?.stack).toContain('boom');
  });

  it('applies the host redactKeys and redact function to data and errors', async () => {
    const { runner, register, row, rows } = setup({
      redactKeys: ['iban'],
      redact: (value: unknown) => (value === 'NL00BANK' ? '[masked]' : value),
    });
    register({
      run: async (ctx) => {
        ctx.setData({ ibanHash: 'x', account: 'NL00BANK' });
        throw new Error('NL00BANK');
      },
    });
    await expect(runner.run('test-job', { trigger: 'api' })).rejects.toThrow();
    const [runId] = rows.keys();
    expect(row(runId).data).toEqual({ ibanHash: '[REDACTED]', account: '[masked]' });
    expect(row(runId).error?.message).toBe('[masked]');
  });

  it('replaces data larger than maxDataBytes with a marker', async () => {
    const { runner, register, rows, row } = setup({ maxDataBytes: 1024 });
    register({ run: async (ctx) => ctx.setData({ text: 'x'.repeat(2000) }) });
    await runner.run('test-job', { trigger: 'api' });
    const [runId] = rows.keys();
    expect(row(runId).data).toEqual({
      _jobRuns: { dataTooLarge: { bytes: 2011, maxBytes: 1024 } },
    });
  });

  it('records a skipped run with the reason as its summary', async () => {
    const { runner, register, rows, row } = setup();
    register({
      run: async (ctx) => {
        ctx.setSummary('ignored');
        ctx.skip('Nothing to import');
      },
    });
    expect(await runner.run('test-job', { trigger: 'schedule' })).toMatchObject({
      status: 'skipped',
    });
    const [runId] = rows.keys();
    expect(row(runId)).toMatchObject({
      status: 'skipped',
      summary: 'Nothing to import',
      error: null,
    });
  });

  it('records a failure when the job throws after skip()', async () => {
    const { runner, register, rows, row } = setup();
    register({
      run: async (ctx) => {
        ctx.skip('no work');
        throw new Error('then broke');
      },
    });
    await expect(runner.run('test-job', { trigger: 'api' })).rejects.toThrow('then broke');
    const [runId] = rows.keys();
    expect(row(runId).status).toBe('failed');
  });

  it('aborts ctx.signal at timeoutMs and records a TimeoutError, even if the job then resolves', async () => {
    const { runner, register, rows, row } = setup();
    let reason: unknown;
    register({
      timeoutMs: 20,
      run: (ctx) =>
        new Promise<void>((resolve) => {
          ctx.signal.addEventListener('abort', () => {
            reason = ctx.signal.reason;
            setTimeout(resolve, 10); // finishes a little after the timeout
          });
        }),
    });

    const error = await runner.run('test-job', { trigger: 'api' }).catch((e: unknown) => e);

    expect(error).toMatchObject({ name: 'TimeoutError', timeoutMs: 20 });
    expect(reason).toBe(error);
    const [runId] = rows.keys();
    expect(row(runId)).toMatchObject({
      status: 'failed',
      timedOutAt: expect.any(Date),
      error: { name: 'TimeoutError' },
    });
  });

  it('records the TimeoutError, not the abort error the job threw', async () => {
    const { runner, register } = setup();
    register({
      timeoutMs: 10,
      run: (ctx) =>
        new Promise<void>((_, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('aborted by signal')));
        }),
    });
    await expect(runner.run('test-job', { trigger: 'api' })).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });

  it('saves heartbeats while the job runs, then stops', async () => {
    vi.useFakeTimers();
    const { runner, register, rows, row } = setup({ heartbeatIntervalMs: 1000 });
    let finish = () => {};
    register({ run: () => new Promise<void>((resolve) => (finish = resolve)) });

    const started = await runner.start('test-job', { trigger: 'api' });
    if (!started.ran) throw new Error('expected a run');
    await vi.advanceTimersByTimeAsync(3500);
    finish();
    await started.done;
    await vi.advanceTimersByTimeAsync(5000);

    const [runId] = rows.keys();
    expect(row(runId).heartbeats).toBe(3);
  });

  it('sends ctx.log to strapi.log with sensitive context removed, marked as already saved', async () => {
    const { runner, register, log } = setup();
    register({
      run: async (ctx) => {
        ctx.log.info('Fetching page', { page: 2, authorization: 'Bearer x' });
        ctx.log.error('Oops');
      },
    });
    const result = await runner.run('test-job', { trigger: 'api' });
    if (!result.ran) throw new Error('expected a run');
    expect(log.info).toHaveBeenCalledWith(`[job-runs] test-job ${result.runId}: Fetching page`, {
      page: 2,
      authorization: '[REDACTED]',
      [CAPTURED]: true,
    });
    // The marker is a symbol: no visible key, nothing in JSON.
    const [, meta] = log.error.mock.calls[0] ?? [];
    expect(Object.keys(meta)).toEqual([]);
    expect(JSON.stringify(meta)).toBe('{}');
    expect(meta[CAPTURED]).toBe(true);
  });

  describe('overlap', () => {
    it('"skip" (default) refuses a second run of the same job in this process', async () => {
      const { runner, register, rows } = setup();
      let finish = () => {};
      register({ run: () => new Promise<void>((resolve) => (finish = resolve)) });

      const first = await runner.start('test-job', { trigger: 'schedule' });
      const second = await runner.start('test-job', { trigger: 'schedule' });
      expect(first.ran).toBe(true);
      // The refusal names the run in progress (v0.6.0), so the admin can link to it.
      expect(second).toEqual({
        ran: false,
        reason: 'running',
        runId: first.ran ? first.runId : '',
      });
      expect(rows.size).toBe(1); // no record for the refused run

      finish();
      if (first.ran) await first.done;
      const third = await runner.start('test-job', { trigger: 'schedule' });
      expect(third.ran).toBe(true);
      finish();
      if (third.ran) await third.done;
    });

    it('"skip" holds when two starts race', async () => {
      const { runner, register } = setup();
      register({ run: async () => {} });
      const results = await Promise.all([
        runner.start('test-job', { trigger: 'api' }),
        runner.start('test-job', { trigger: 'api' }),
      ]);
      expect(results.filter((r) => r.ran)).toHaveLength(1);
      for (const r of results) if (r.ran) await r.done;
    });

    it('"allow" permits parallel runs', async () => {
      const { runner, register, rows } = setup();
      let finish = () => {};
      const gate = new Promise<void>((resolve) => (finish = resolve));
      register({ overlap: 'allow', run: () => gate });

      const first = await runner.start('test-job', { trigger: 'api' });
      const second = await runner.start('test-job', { trigger: 'api' });
      expect(first.ran && second.ran).toBe(true);
      expect(rows.size).toBe(2);
      finish();
      if (first.ran) await first.done;
      if (second.ran) await second.done;
    });

    it('frees the slot after a failure', async () => {
      const { runner, register } = setup();
      register({ run: async () => Promise.reject(new Error('x')) });
      await expect(runner.run('test-job', { trigger: 'api' })).rejects.toThrow('x');
      await expect(runner.run('test-job', { trigger: 'api' })).rejects.toThrow('x');
    });
  });

  describe('best-effort store writes', () => {
    it('runs the job when the store fails, and logs each failed write', async () => {
      const { runner, register, behaviour, log } = setup();
      behaviour.fail = true;
      const job = vi.fn(async () => {});
      register({ run: job });

      expect(await runner.run('test-job', { trigger: 'api' })).toMatchObject({
        status: 'succeeded',
      });
      expect(job).toHaveBeenCalledOnce();
      const warnings = log.warn.mock.calls.map(([m]) => m as string);
      expect(warnings.some((m) => m.includes("couldn't record the start of run"))).toBe(true);
      expect(warnings.some((m) => m.includes("couldn't save the result of run"))).toBe(true);
      expect(warnings.every((m) => !m.includes('    at '))).toBe(true); // no stack traces
    });

    it('stops waiting for a store after storeTimeoutMs', async () => {
      const { runner, register, behaviour, log } = setup({ storeTimeoutMs: 100 });
      behaviour.hang = true;
      register({ run: async () => {} });

      const startedAt = Date.now();
      expect(await runner.run('test-job', { trigger: 'api' })).toMatchObject({
        status: 'succeeded',
      });
      expect(Date.now() - startedAt).toBeLessThan(1000);
      expect(loggedText(log)).toContain('no answer within 100 ms');
    });
  });

  describe('refusals', () => {
    it('throws for an unknown job', async () => {
      const { runner } = setup();
      await expect(runner.start('nope', { trigger: 'api' })).rejects.toThrow(
        'no job named "nope" is registered'
      );
    });

    it.each([
      [{ trigger: 'cron' }, 'trigger must be one of'],
      [{ trigger: 'manual', triggeredBy: -1 }, 'triggeredBy must be a positive integer'],
      [{ trigger: 'manual', triggeredBy: '1' }, 'triggeredBy must be a positive integer'],
    ])('rejects the options %j', async (options, message) => {
      const { runner, register } = setup();
      register({ run: async () => {} });
      await expect(
        runner.start('test-job', options as unknown as Parameters<JobRunner['start']>[1])
      ).rejects.toThrow(message);
    });

    it('rejects setData() with something other than an object, failing the run', async () => {
      const { runner, register } = setup();
      register({
        run: async (ctx) => ctx.setData([1] as unknown as Record<string, unknown>),
      });
      await expect(runner.run('test-job', { trigger: 'api' })).rejects.toThrow(
        'setData() needs an object'
      );
    });
  });

  describe('run events (spec §19.2)', () => {
    /** Events go out without waiting for listeners; let them through. */
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('emits job-runs.run.succeeded as a CloudEvent with the run in data', async () => {
      const { runner, register, events, emit } = setup();
      register({ run: async (ctx) => ctx.setSummary('done') });
      const result = await runner.run('test-job', { trigger: 'manual', triggeredBy: 3 });
      await flush();
      if (!result.ran) throw new Error('expected a run');

      expect(emit).toHaveBeenCalledWith('job-runs.run.succeeded', events[0]);
      expect(events).toEqual([
        {
          specversion: '1.0',
          id: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}$/),
          source: 'strapi://test-app/job-runs',
          type: 'job-runs.run.succeeded',
          subject: 'test-job',
          time: expect.any(String),
          datacontenttype: 'application/json',
          jobrunsdataversion: '1',
          data: {
            runId: result.runId,
            jobName: 'test-job',
            status: 'succeeded',
            trigger: 'manual',
            instance: expect.any(String),
            startedAt: expect.any(String),
            finishedAt: expect.any(String),
            durationMs: expect.any(Number),
            summary: 'done',
            error: null,
            consecutiveFailures: 0,
            adminUrl: null,
          },
        },
      ]);
      expect(events[0]?.id).not.toBe(result.runId);
    });

    it('emits failed with a safe error and the streak from the job state, then recovered', async () => {
      const { runner, register, events, jobState } = setup();
      let fail = true;
      register({
        run: async () => {
          if (fail) throw new Error('bad password: hunter2', { cause: { password: 'x' } });
        },
      });
      await runner.run('test-job', { trigger: 'api' }).catch(() => {});
      await runner.run('test-job', { trigger: 'api' }).catch(() => {});
      expect(jobState.get('test-job')).toEqual({ lastOutcome: 'failed', consecutiveFailures: 2 });
      fail = false;
      await runner.run('test-job', { trigger: 'api' });
      await runner.run('test-job', { trigger: 'api' });
      fail = true;
      await runner.run('test-job', { trigger: 'api' }).catch(() => {});
      await flush();

      expect(events.map((e) => [e.type, e.data.consecutiveFailures])).toEqual([
        ['job-runs.run.failed', 1],
        ['job-runs.run.failed', 2],
        ['job-runs.run.succeeded', 0],
        ['job-runs.run.recovered', 0], // only after a failure
        ['job-runs.run.succeeded', 0],
        ['job-runs.run.failed', 1],
      ]);
      expect(events[0]?.data.error).toEqual({ name: 'Error', message: 'bad password: hunter2' });
      // The same run's succeeded and recovered events are separate events.
      expect(events[2]?.data.runId).toBe(events[3]?.data.runId);
      expect(events[2]?.id).not.toBe(events[3]?.id);
    });

    it('records nothing, and emits nothing, when the final write fails', async () => {
      const { runner, register, events, behaviour, jobState, log } = setup();
      register({ run: async () => Promise.reject(new Error('x')) });
      behaviour.fail = true;
      await runner.run('test-job', { trigger: 'api' }).catch(() => {});
      await flush();
      // With the strapi-db store, the run, its job state and its events stand or fall together.
      expect(events).toEqual([]);
      expect(jobState.size).toBe(0);
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringMatching(/couldn't save the result of run/)
      );
    });

    it('emits job-runs.run.timed-out when the timeout fires, then failed when the job ends', async () => {
      const { runner, register, events } = setup();
      register({
        timeoutMs: 10,
        run: (ctx) =>
          new Promise<void>((resolve) => {
            ctx.signal.addEventListener('abort', () => setTimeout(resolve, 30));
          }),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(events.map((e) => e.type)).toEqual(['job-runs.run.timed-out']);
      expect(events[0]?.data).toMatchObject({
        status: 'running',
        finishedAt: null,
        durationMs: null,
        error: { name: 'TimeoutError' },
        consecutiveFailures: 1,
      });

      await started.done;
      await flush();
      expect(events.map((e) => e.type)).toEqual(['job-runs.run.timed-out', 'job-runs.run.failed']);
    });

    it('emits nothing for a skipped run or a refused start', async () => {
      const { runner, register, events } = setup();
      register({ run: async (ctx) => ctx.skip('nothing to do') });
      await runner.run('test-job', { trigger: 'api' });
      await flush();
      expect(events).toEqual([]);
    });

    it("never lets a listener's error reach the run", async () => {
      const { runner, register, emit, log } = setup();
      emit.mockRejectedValueOnce(new Error('listener broke'));
      register({ run: async () => {} });
      expect(await runner.run('test-job', { trigger: 'api' })).toMatchObject({
        status: 'succeeded',
      });
      await flush();
      expect(log.warn).toHaveBeenCalledWith(
        '[job-runs] a listener for job-runs.run.succeeded failed: Error: listener broke'
      );
    });
  });

  describe('singleton locks (spec §6, §7)', () => {
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('takes the lock with the job key and a lease of 3 heartbeats, and never for other jobs', async () => {
      const { runner, register, lock } = setup({ heartbeatIntervalMs: 2000 });
      register({ singleton: true, run: async () => {} });
      register({ name: 'plain-job', run: async () => {} });
      await runner.run('test-job', { trigger: 'api' });
      await runner.run('plain-job', { trigger: 'api' });
      expect(lock.acquires).toEqual([{ key: 'job-runs:test-job', ttlMs: 6000 }]);
      expect(lock.handles[0]?.released).toBe(1);
    });

    it('releases the lock after the final record is written', async () => {
      const { runner, register, rows, lock } = setup();
      register({ singleton: true, run: async () => {} });
      let statusAtRelease: unknown;
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      const handle = lock.handles[0];
      if (!handle) throw new Error('expected a handle');
      const release = handle.release;
      handle.release = async () => {
        statusAtRelease = rows.get(started.runId)?.status;
        await release();
      };
      await started.done;
      expect(statusAtRelease).toBe('succeeded');
    });

    it('returns locked without a run record when the lock is held elsewhere', async () => {
      const { runner, register, rows, log, lock } = setup();
      register({ singleton: true, run: async () => {} });
      lock.mode = 'held';
      expect(await runner.start('test-job', { trigger: 'schedule' })).toEqual({
        ran: false,
        reason: 'locked',
      });
      expect(rows.size).toBe(0);
      expect(log.debug).toHaveBeenCalledWith(
        '[job-runs] test-job: not started, its lock is held elsewhere'
      );
      // The in-process slot was freed: the next start runs.
      lock.mode = 'free';
      expect(await runner.run('test-job', { trigger: 'api' })).toMatchObject({ ran: true });
    });

    it('returns lock-capacity with a warning, without a run record', async () => {
      const { runner, register, rows, log, lock } = setup();
      register({ singleton: true, run: async () => {} });
      lock.mode = 'capacity';
      expect(await runner.run('test-job', { trigger: 'api' })).toEqual({
        ran: false,
        reason: 'lock-capacity',
      });
      expect(rows.size).toBe(0);
      expect(log.warn).toHaveBeenCalledWith(
        '[job-runs] test-job: not started, the lock provider is at its limit (lock-capacity)'
      );
    });

    it('throws and runs nothing when the lock provider fails (ADR-0010 B21)', async () => {
      const { runner, register, rows, lock } = setup();
      const run = vi.fn(async () => {});
      register({ singleton: true, run });
      lock.mode = 'fail';
      await expect(runner.start('test-job', { trigger: 'api' })).rejects.toThrow(
        `job-runs: couldn't take the lock for job "test-job", so it didn't run: Error: database is down`
      );
      expect(run).not.toHaveBeenCalled();
      expect(rows.size).toBe(0);
      lock.mode = 'free';
      expect(await runner.run('test-job', { trigger: 'api' })).toMatchObject({ ran: true });
    });

    it('gives up after storeTimeoutMs, and releases a lock that arrives later', async () => {
      const { runner, register, rows, lock } = setup({ storeTimeoutMs: 100 });
      register({ singleton: true, run: async () => {} });
      lock.mode = 'late';
      await expect(runner.start('test-job', { trigger: 'api' })).rejects.toThrow(
        'no answer within 100 ms'
      );
      expect(rows.size).toBe(0);
      lock.deliverLate();
      await flush();
      expect(lock.handles[0]?.released).toBe(1);
    });

    it('aborts ctx.signal with a LockLostError and fails the run when the lock is lost', async () => {
      const { runner, register, row, lock, log } = setup();
      let reason: unknown;
      register({
        singleton: true,
        run: (ctx) =>
          new Promise<void>((resolve) => {
            ctx.signal.addEventListener('abort', () => {
              reason = ctx.signal.reason;
              resolve();
            });
          }),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      lock.handles[0]?.fireLost();
      const outcome = await started.done;
      expect((reason as Error).name).toBe('LockLostError');
      expect(outcome).toMatchObject({ status: 'failed', error: reason });
      expect(row(started.runId)).toMatchObject({
        status: 'failed',
        error: { name: 'LockLostError' },
      });
      expect(log.warn).toHaveBeenCalledWith(
        `[job-runs] test-job ${started.runId}: lost its singleton lock while running`
      );
      expect(lock.handles[0]?.released).toBe(1);
    });

    it('makes run() throw the LockLostError', async () => {
      const { runner, register, lock } = setup();
      register({
        singleton: true,
        run: (ctx) =>
          new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve())),
      });
      const result = runner.run('test-job', { trigger: 'api' });
      await flush();
      lock.handles[0]?.fireLost();
      await expect(result).rejects.toMatchObject({ name: 'LockLostError' });
    });

    it('keeps the TimeoutError when the lock is lost after the timeout (the first reason wins)', async () => {
      const { runner, register, row, lock } = setup();
      register({
        singleton: true,
        timeoutMs: 10,
        run: () => new Promise<void>((resolve) => setTimeout(resolve, 60)),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      await new Promise((resolve) => setTimeout(resolve, 30));
      lock.handles[0]?.fireLost();
      await started.done;
      expect(row(started.runId)).toMatchObject({ error: { name: 'TimeoutError' } });
    });

    it('keeps the LockLostError when the timeout fires after the lock was lost', async () => {
      const { runner, register, row, lock, events } = setup();
      register({
        singleton: true,
        timeoutMs: 40,
        run: () => new Promise<void>((resolve) => setTimeout(resolve, 80)),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      lock.handles[0]?.fireLost();
      await started.done;
      await flush();
      expect(row(started.runId)).toMatchObject({ error: { name: 'LockLostError' } });
      expect(row(started.runId).timedOutAt).toBeUndefined();
      expect(events.map((e) => e.type)).toEqual(['job-runs.run.failed']);
    });

    it('holds the lock after a timeout until the job settles', async () => {
      const { runner, register, lock } = setup();
      let finish = () => {};
      register({
        singleton: true,
        timeoutMs: 10,
        run: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(lock.handles[0]?.released).toBe(0);
      finish();
      await started.done;
      expect(lock.handles[0]?.released).toBe(1);
    });

    it('releases the lock when the job throws', async () => {
      const { runner, register, lock } = setup();
      register({
        singleton: true,
        run: async () => {
          throw new Error('boom');
        },
      });
      await expect(runner.run('test-job', { trigger: 'api' })).rejects.toThrow('boom');
      expect(lock.handles[0]?.released).toBe(1);
    });

    it('logs a failed release without failing the run', async () => {
      const { runner, register, log, lock } = setup();
      register({ singleton: true, run: async () => {} });
      lock.releaseFails = true;
      const result = await runner.run('test-job', { trigger: 'api' });
      expect(result).toMatchObject({ status: 'succeeded' });
      if (!result.ran) throw new Error('expected a run');
      expect(log.warn).toHaveBeenCalledWith(
        `[job-runs] couldn't release the lock of run ${result.runId}: Error: unlock failed`
      );
    });

    it('checks overlap before the lock: a second start in this process never asks for it', async () => {
      const { runner, register, lock } = setup();
      let finish = () => {};
      register({
        singleton: true,
        run: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      });
      const first = await runner.start('test-job', { trigger: 'api' });
      expect(await runner.start('test-job', { trigger: 'api' })).toMatchObject({
        ran: false,
        reason: 'running',
      });
      expect(lock.acquires).toHaveLength(1);
      finish();
      if (first.ran) await first.done;
    });
  });

  describe('log capture (spec §8)', () => {
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('saves ctx.log lines with the run, numbered from 1, and still writes them to strapi.log', async () => {
      const { runner, register, lines, log } = setup();
      register({
        run: async (ctx) => {
          ctx.log.info('first', { rows: 2, password: 'hunter2' });
          ctx.log.warn('second');
          ctx.log.error('third');
        },
      });
      const result = await runner.run('test-job', { trigger: 'api' });
      if (!result.ran) throw new Error('expected a run');
      expect(lines()).toEqual([
        expect.objectContaining({
          runId: result.runId,
          seq: 1,
          level: 'info',
          message: 'first',
          source: 'job',
          context: { rows: 2, password: '[REDACTED]' },
          timestamp: expect.any(Date),
        }),
        expect.objectContaining({ seq: 2, level: 'warn', message: 'second', context: null }),
        expect.objectContaining({ seq: 3, level: 'error', message: 'third' }),
      ]);
      expect(log.info).toHaveBeenCalledWith(`[job-runs] test-job ${result.runId}: first`, {
        rows: 2,
        password: '[REDACTED]',
        [CAPTURED]: true,
      });
    });

    it('stores only lines at minLogLevel or above (info by default)', async () => {
      const quiet = setup();
      quiet.register({
        run: async (ctx) => {
          ctx.log.debug('detail');
          ctx.log.info('kept');
        },
      });
      await quiet.runner.run('test-job', { trigger: 'api' });
      expect(quiet.lines().map((l) => l.message)).toEqual(['kept']);

      const verbose = setup({ minLogLevel: 'debug' });
      verbose.register({
        run: async (ctx) => {
          ctx.log.debug('detail');
        },
      });
      await verbose.runner.run('test-job', { trigger: 'api' });
      expect(verbose.lines().map((l) => l.message)).toEqual(['detail']);
    });

    it('saves in batches of logBatch.size, in seq order', async () => {
      const { runner, register, batches } = setup({ logBatch: { size: 2 } });
      register({
        run: async (ctx) => {
          for (let i = 1; i <= 5; i += 1) ctx.log.info(`line ${i}`);
        },
      });
      await runner.run('test-job', { trigger: 'api' });
      expect(batches.map((b) => b.map((l) => l.seq))).toEqual([[1, 2], [3, 4], [5]]);
    });

    it('saves buffered lines every logBatch.intervalMs while the job runs', async () => {
      const { runner, register, batches } = setup({ logBatch: { intervalMs: 100 } });
      let finish = () => {};
      register({
        run: (ctx) =>
          new Promise<void>((resolve) => {
            ctx.log.info('early');
            finish = resolve;
          }),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(batches.map((b) => b.map((l) => l.message))).toEqual([['early']]);
      finish();
      if (started.ran) await started.done;
    });

    it('drops lines past maxEntriesPerRun and counts them in data', async () => {
      const { runner, register, lines, row } = setup({ logLimits: { maxEntriesPerRun: 3 } });
      register({
        run: async (ctx) => {
          ctx.setData({ rows: 1 });
          for (let i = 1; i <= 5; i += 1) ctx.log.info(`line ${i}`);
        },
      });
      const result = await runner.run('test-job', { trigger: 'api' });
      if (!result.ran) throw new Error('expected a run');
      expect(lines()).toHaveLength(3);
      expect(row(result.runId).data).toEqual({ rows: 1, _jobRuns: { droppedLogLines: 2 } });
    });

    it('runs the job when the log store fails, and counts the lost lines as dropped', async () => {
      const { runner, register, row, log, logBehaviour } = setup();
      logBehaviour.fail = true;
      register({
        run: async (ctx) => {
          ctx.log.info('a');
          ctx.log.info('b');
        },
      });
      const result = await runner.run('test-job', { trigger: 'api' });
      if (!result.ran) throw new Error('expected a run');
      expect(result.status).toBe('succeeded');
      expect(row(result.runId).data).toEqual({ _jobRuns: { droppedLogLines: 2 } });
      expect(log.warn).toHaveBeenCalledWith(
        `[job-runs] couldn't save 2 log line(s) of run ${result.runId}: Error: log store is down`
      );
    });

    it("doesn't store lines logged after the run ended, and says so once", async () => {
      const { runner, register, lines, log } = setup();
      let late = () => {};
      register({
        run: async (ctx) => {
          ctx.log.info('on time');
          late = () => {
            ctx.log.info('late 1');
            ctx.log.info('late 2');
          };
        },
      });
      await runner.run('test-job', { trigger: 'api' });
      late();
      await flush();
      expect(lines().map((l) => l.message)).toEqual(['on time']);
      expect(
        log.debug.mock.calls.filter(([m]) => String(m).includes("aren't saved with it"))
      ).toHaveLength(1);
    });

    it('gives getCurrentRun() to everything the job awaits or schedules, and nothing else', async () => {
      const { runner, register } = setup();
      const seen: Array<string | null> = [];
      register({
        run: async () => {
          seen.push(getCurrentRun()?.runId ?? null);
          await new Promise((resolve) => setTimeout(resolve, 5));
          seen.push(getCurrentRun()?.runId ?? null);
          await new Promise<void>((resolve) =>
            setImmediate(() => {
              void Promise.resolve().then(() => {
                seen.push(getCurrentRun()?.runId ?? null);
                resolve();
              });
            })
          );
        },
      });
      expect(getCurrentRun()).toBeNull();
      const result = await runner.run('test-job', { trigger: 'api' });
      if (!result.ran) throw new Error('expected a run');
      expect(seen).toEqual([result.runId, result.runId, result.runId]);
      expect(getCurrentRun()).toBeNull();
    });

    it('keeps two parallel runs apart', async () => {
      const { runner, register, lines } = setup();
      const seen: Record<string, string[]> = {};
      register({
        overlap: 'allow',
        run: async (ctx) => {
          for (let i = 0; i < 3; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 1 + Math.random() * 5));
            seen[ctx.runId] = [...(seen[ctx.runId] ?? []), getCurrentRun()?.runId ?? 'none'];
            ctx.log.info(`step ${i}`);
          }
        },
      });
      const [a, b] = await Promise.all([
        runner.run('test-job', { trigger: 'api' }),
        runner.run('test-job', { trigger: 'api' }),
      ]);
      for (const result of [a, b]) {
        if (!result.ran) throw new Error('expected a run');
        expect(seen[result.runId]).toEqual([result.runId, result.runId, result.runId]);
        const own = lines().filter((l) => l.runId === result.runId);
        expect(own.map((l) => l.seq)).toEqual([1, 2, 3]);
      }
    });
  });

  describe('shutdown (spec §10.3)', () => {
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('aborts running jobs with a ShutdownError and records them as interrupted, logs saved', async () => {
      const { runner, register, row, lines, events, lock } = setup();
      let reason: unknown;
      register({
        singleton: true,
        run: (ctx) =>
          new Promise<void>((resolve) => {
            ctx.log.info('working');
            ctx.signal.addEventListener('abort', () => {
              reason = ctx.signal.reason;
              ctx.log.warn('stopping');
              resolve();
            });
          }),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');

      expect(await runner.shutdown(1000)).toEqual({ interrupted: 1 });
      expect((reason as Error).name).toBe('ShutdownError');
      expect(row(started.runId)).toMatchObject({
        status: 'interrupted',
        error: { name: 'ShutdownError' },
        finishedAt: expect.any(Date),
      });
      expect(lines().map((l) => l.message)).toEqual(['working', 'stopping']);
      expect(lock.handles[0]?.released).toBe(1);
      expect(await started.done).toMatchObject({ status: 'interrupted' });
      await flush();
      expect(events.map((e) => e.type)).toEqual(['job-runs.run.interrupted']);
    });

    it('records a job that ignores the signal as interrupted once shutdownGraceMs is over', async () => {
      const { runner, register, row, lines } = setup();
      let finish = () => {};
      register({
        run: (ctx) =>
          new Promise<void>((resolve) => {
            ctx.log.info('busy');
            finish = resolve; // ignores ctx.signal
          }),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      const begun = Date.now();
      expect(await runner.shutdown(50)).toEqual({ interrupted: 1 });
      expect(Date.now() - begun).toBeGreaterThanOrEqual(45);
      expect(row(started.runId)).toMatchObject({
        status: 'interrupted',
        error: { name: 'ShutdownError' },
      });
      expect(lines().map((l) => l.message)).toEqual(['busy']);

      // The job finishing afterwards doesn't write a second result.
      finish();
      expect(await started.done).toMatchObject({ status: 'interrupted' });
      expect(row(started.runId).status).toBe('interrupted');
    });

    it('keeps a run that finished in time as it finished, and refuses new runs', async () => {
      const { runner, register, row } = setup();
      register({ name: 'quick', run: async () => {} });
      const done = await runner.run('quick', { trigger: 'api' });
      expect(await runner.shutdown(1000)).toEqual({ interrupted: 0 });
      if (!done.ran) throw new Error('expected a run');
      expect(row(done.runId).status).toBe('succeeded');
      await expect(runner.start('quick', { trigger: 'api' })).rejects.toThrow(
        'job-runs: job "quick" didn\'t start: Strapi is shutting down'
      );
    });

    it('keeps the TimeoutError when the job had already timed out (the first reason wins)', async () => {
      const { runner, register, row } = setup();
      register({
        timeoutMs: 10,
        run: (ctx) =>
          new Promise<void>((resolve) =>
            ctx.signal.addEventListener('abort', () => setTimeout(resolve, 30))
          ),
      });
      const started = await runner.start('test-job', { trigger: 'api' });
      if (!started.ran) throw new Error('expected a run');
      await new Promise((resolve) => setTimeout(resolve, 15));
      await runner.shutdown(1000);
      expect(row(started.runId)).toMatchObject({
        status: 'failed',
        error: { name: 'TimeoutError' },
      });
    });
  });
});
