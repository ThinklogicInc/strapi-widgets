import { hostname } from 'node:os';
import { performance } from 'node:perf_hooks';

import type { Core } from '@strapi/strapi';
import type {
  LockHandle,
  LogStore,
  RunPatch,
  RunStore,
} from '@thinklogicinc/job-runs-provider-kit';

import { type JobRunsConfig, logBatch, logLimits } from '../config';
import { lockKey, PLUGIN_ID } from '../constants';
import type {
  JobContext,
  JobDefinition,
  JobRegistry,
  JobRunEventData,
  JobRunner,
  LogLevel,
  RunOutcome,
  RunStatus,
  RunTrigger,
  StartOptions,
} from '../jobs/types';
import { createBestEffort, errorText } from '../runtime/best-effort';
import {
  JobTimeoutError,
  LockLostError,
  RunNotStartedError,
  ShutdownError,
} from '../runtime/errors';
import { CAPTURED } from '../runtime/log-transport';
import { outsideRun, runInScope } from '../runtime/run-context';
import { createRunLog } from '../runtime/run-log';
import { createSanitizer, limitData, withDroppedLogLines } from '../runtime/sanitize';
import { createUlidGenerator } from '../runtime/ulid';
import type { LockService } from './lock';
import { MAINTENANCE_JOB } from './maintenance';
import type { EventBase, Outbox } from './outbox';

const TRIGGERS: RunTrigger[] = ['schedule', 'manual', 'boot', 'api'];
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
const MAX_SUMMARY = 255;
const MAX_INSTANCE = 255;

/** One line of at most 255 characters, for `summary`. */
const oneLine = (text: unknown) => {
  const line = String(text)
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim();
  return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY - 1)}…` : line;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A lock provider's capacity error is recognised by its `code` (ADR-0010 B19). */
const isLockCapacity = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === 'lock-capacity';

/** The lease the runner asks lock providers for, in heartbeat intervals (ADR-0010 B20). */
const LOCK_TTL_HEARTBEATS = 3;

/**
 * Starts jobs and records their runs (spec §6). Every store write is best-effort: a failing or
 * slow store is logged and the job keeps going.
 *
 * Emits `job-runs.run.failed`, `.succeeded` and `.timed-out` on `strapi.eventHub` (spec §19.2),
 * without waiting for listeners; a listener that throws is logged and never affects the run.
 *
 * Singleton jobs take their lock in `start()` and hold it until the job settles, even after a
 * timeout (spec §6, §7); a lost lock aborts `ctx.signal` with a `LockLostError`.
 *
 * Each job runs in its own AsyncLocalStorage scope (spec §8): `getCurrentRun()` works anywhere
 * inside it, and `ctx.log` lines are kept in the run's log buffer and saved through the log store
 * (best-effort), as well as going to `strapi.log`.
 *
 * Lines written to `strapi.log` during a run are captured by the `logs` service's transport.
 *
 * Not yet here: `captureLog` (v0.4.0 part 3), shutdown
 * handling (v0.5.0).
 */
/** The runner as the plugin itself sees it: adopters' `JobRunner`, plus shutdown. */
export interface InternalRunner extends JobRunner {
  /** Spec §10.3 for this process's runs. Called from `destroy()`; not part of the public API. */
  shutdown(graceMs: number): Promise<{ interrupted: number }>;
}

const runner = ({ strapi }: { strapi: Core.Strapi }): InternalRunner => {
  const plugin = () => strapi.plugin(PLUGIN_ID);
  const config = <K extends keyof JobRunsConfig>(key: K) =>
    plugin().config(key) as JobRunsConfig[K];
  const registry = () => plugin().service('registry') as JobRegistry;
  const stores = () => plugin().service('stores') as { runStore(): RunStore; logStore(): LogStore };
  const runStore = () => stores().runStore();
  const lockService = () => plugin().service('lock') as LockService;

  const instance = hostname().slice(0, MAX_INSTANCE) || 'unknown';
  const nextId = createUlidGenerator();
  const save = createBestEffort(strapi.log, () => config('storeTimeoutMs'));
  /** Runs in progress in this process, by job name (for `overlap: "skip"`). */
  const inProgress = new Map<string, number>();
  /** Runs in progress in this process, by run ID, for shutdown (spec §10.3). */
  const active = new Map<
    string,
    {
      jobName: string;
      shutDown(reason: ShutdownError): void;
      interrupt(): Promise<RunOutcome>;
      settled: Promise<void>;
    }
  >();
  let stopping = false;

  const sanitizer = () =>
    createSanitizer({ redactKeys: config('redactKeys'), redact: config('redact') });

  const outbox = () => plugin().service('outbox') as Outbox;

  /**
   * Takes a singleton job's lock (spec §6 step 2): a handle, `null` when it's held elsewhere, or
   * `'capacity'` at the provider's own limit. Any other failure, or no answer within
   * `storeTimeoutMs`, throws, and the job doesn't run (ADR-0010 B21). A handle that arrives after
   * the timeout is released at once, so the lock isn't left held.
   */
  const acquireLock = async (job: JobDefinition): Promise<LockHandle | null | 'capacity'> => {
    const lock = lockService();
    const ms = config('storeTimeoutMs');
    const attempt = Promise.resolve().then(() =>
      lock.tryAcquire(lockKey(job.name), {
        ttlMs: LOCK_TTL_HEARTBEATS * config('heartbeatIntervalMs'),
      })
    );
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timed-out'>((resolve) => {
      timer = setTimeout(() => resolve('timed-out'), ms);
      timer.unref?.();
    });
    try {
      const result = await Promise.race([attempt, timedOut]);
      if (result !== 'timed-out') return result;
    } catch (error) {
      if (isLockCapacity(error)) return 'capacity';
      throw new RunNotStartedError(
        `job-runs: couldn't take the lock for job "${job.name}", so it didn't run: ${errorText(error)}`,
        'lock-failed'
      );
    } finally {
      clearTimeout(timer);
    }
    attempt.then((late) => late?.release()).catch(() => {}); // a late failure leaves nothing to release
    throw new RunNotStartedError(
      `job-runs: couldn't take the lock for job "${job.name}", so it didn't run: no answer within ${ms} ms`,
      'lock-failed'
    );
  };

  const execute = async (
    job: JobDefinition,
    runId: string,
    trigger: RunTrigger,
    store: RunStore,
    startedOn: Date,
    lock: LockHandle | null
  ): Promise<RunOutcome> => {
    const clean = sanitizer();
    const logStore = stores().logStore();
    const runLog = createRunLog({
      runId,
      minLogLevel: config('minLogLevel'),
      limits: logLimits(config('logLimits')),
      batch: logBatch(config('logBatch')),
      // Outside the run's scope, so a failed save's own warning is never captured into the run.
      append: (entries) =>
        outsideRun(() =>
          save(`save ${entries.length} log line(s) of run ${runId}`, () => logStore.append(entries))
        ),
      onLate: () =>
        outsideRun(() =>
          strapi.log.debug(
            `[job-runs] ${job.name} ${runId}: lines logged after the run ended aren't saved with it`
          )
        ),
    });
    const eventBase = (
      fields: Pick<JobRunEventData, 'status' | 'finishedAt' | 'durationMs' | 'summary' | 'error'>
    ): EventBase => ({
      runId,
      jobName: job.name,
      trigger,
      instance,
      startedAt: startedOn.toISOString(),
      ...fields,
      adminUrl: null,
    });
    const controller = new AbortController();
    const startedAt = performance.now();
    // Set from callbacks (ctx, the timeout), so kept in an object rather than narrowed locals.
    const state: {
      data: Record<string, unknown> | null;
      summary: string | null;
      skipReason: string | null;
      timeoutError: JobTimeoutError | null;
      lockLostError: LockLostError | null;
      shutdownError: ShutdownError | null;
    } = {
      data: null,
      summary: null,
      skipReason: null,
      timeoutError: null,
      lockLostError: null,
      shutdownError: null,
    };

    // Spec §6 step 8 and ADR-0010 B7: a lost lock aborts the job, unless the timeout already did
    // (the first reason wins). Either way it's logged: another instance may now start the job.
    const onLockLost = () => {
      strapi.log.warn(`[job-runs] ${job.name} ${runId}: lost its singleton lock while running`);
      if (controller.signal.aborted) return;
      state.lockLostError = new LockLostError(job.name);
      controller.abort(state.lockLostError);
    };
    if (lock) {
      if (lock.lost.aborted) onLockLost();
      else lock.lost.addEventListener('abort', onLockLost, { once: true });
    }
    // Held until the job settles, even after a timeout (spec §6 step 7); release() never rejects
    // by contract, but a provider that breaks it is only logged.
    const releaseLock = async () => {
      if (!lock) return;
      lock.lost.removeEventListener('abort', onLockLost);
      await save(`release the lock of run ${runId}`, () => lock.release());
    };

    const heartbeat = setInterval(() => {
      void save(`save the heartbeat of run ${runId}`, () => store.heartbeat(runId));
    }, config('heartbeatIntervalMs'));
    heartbeat.unref?.();

    let timer: NodeJS.Timeout | undefined;
    if (job.timeoutMs !== undefined) {
      const { timeoutMs } = job;
      timer = setTimeout(() => {
        if (controller.signal.aborted) return; // the lock was lost first
        state.timeoutError = new JobTimeoutError(job.name, timeoutMs);
        strapi.log.warn(`[job-runs] ${job.name} ${runId}: timed out after ${timeoutMs} ms`);
        controller.abort(state.timeoutError);
        const timeoutError = clean.error(state.timeoutError, job.captureStack === true);
        void save(`record the timeout of run ${runId}`, () =>
          store.update(runId, { timedOutAt: new Date() })
        ).then(() =>
          // The run is still going: it counts as failing in the event, without recording it yet.
          outbox().publish(
            'job-runs.run.timed-out',
            eventBase({
              status: 'running',
              finishedAt: null,
              durationMs: null,
              summary: state.summary,
              error: timeoutError,
            }),
            'peek-failure'
          )
        );
      }, timeoutMs);
      timer.unref?.();
    }

    const write = (level: LogLevel) => (message: string, context?: Record<string, unknown>) => {
      const safe = context === undefined ? null : clean.record(context);
      runLog.write(level, String(message), safe, 'job');
      // Marked, so the strapi.log transport doesn't save the line a second time (ADR-0010 B28).
      strapi.log[level](`[job-runs] ${job.name} ${runId}: ${String(message)}`, {
        ...safe,
        [CAPTURED]: true,
      });
    };
    const ctx: JobContext = {
      runId,
      trigger,
      signal: controller.signal,
      log: Object.fromEntries(LEVELS.map((level) => [level, write(level)])) as JobContext['log'],
      setData(patch) {
        if (!isPlainObject(patch)) throw new TypeError('job-runs: setData() needs an object');
        state.data = { ...state.data, ...patch };
      },
      setSummary(text) {
        state.summary = oneLine(text);
      },
      skip(reason) {
        state.skipReason = oneLine(reason) || 'skipped';
      },
    };

    /** The job's own promise, as an outcome; it never rejects. */
    const settled = (async (): Promise<{ threw: boolean; error?: unknown }> => {
      try {
        await runInScope(
          {
            runId,
            jobName: job.name,
            log: runLog,
            sanitizer: clean,
            captureStack: job.captureStack === true,
          },
          () => job.run(ctx)
        );
        return { threw: false };
      } catch (thrown) {
        return { threw: true, error: thrown };
      }
    })();

    /**
     * Writes the run's final record, once: when the job settles, or earlier when shutdown gives up
     * waiting for it (`outcome` null: spec §10.3 step 5). Whichever comes first wins.
     */
    let finishing: Promise<RunOutcome> | null = null;
    const finish = (outcome: { threw: boolean; error?: unknown } | null) => {
      finishing ??= (async (): Promise<RunOutcome> => {
        clearInterval(heartbeat);
        if (timer) clearTimeout(timer);
        // From here on the run is over, so a lost lock no longer affects it.
        lock?.lost.removeEventListener('abort', onLockLost);
        // Spec §6 step 9: the remaining log lines are saved before the final record, which counts
        // the lines that couldn't be (ADR-0010 B16's `_jobRuns` markers).
        await runLog.close();

        let status: RunStatus;
        let error = outcome?.error;
        let summary = state.summary;
        if (outcome === null) {
          // Shutdown's grace period ended with the job still going (spec §10.3).
          status = 'interrupted';
          error = state.shutdownError ?? new ShutdownError(job.name);
        } else if (state.timeoutError) {
          // Spec §6: a run that settles after its timeout failed, whatever the job did.
          status = 'failed';
          error = state.timeoutError;
        } else if (state.lockLostError) {
          // The same for a run whose lock was lost (spec §6, ADR-0010 B7).
          status = 'failed';
          error = state.lockLostError;
        } else if (state.shutdownError) {
          // Aborted by shutdown and stopped in time: interrupted, whatever the job did (spec §6).
          status = 'interrupted';
          error = state.shutdownError;
        } else if (outcome.threw) {
          status = 'failed';
        } else if (state.skipReason !== null) {
          status = 'skipped';
          summary = state.skipReason;
        } else {
          status = 'succeeded';
        }

        const safeError =
          status === 'failed' || status === 'interrupted'
            ? clean.error(error, job.captureStack === true)
            : null;
        if (safeError) {
          // Name and message only, with sensitive values removed; the stack stays in the record.
          strapi.log.warn(
            `[job-runs] ${job.name} ${runId}: ${status}: ${safeError.name}: ${safeError.message}`
          );
        } else {
          strapi.log.debug(`[job-runs] ${job.name} ${runId}: ${status}`);
        }

        const patch: RunPatch = {
          status,
          finishedAt: new Date(),
          durationMs: Math.round(performance.now() - startedAt),
          summary,
          data: withDroppedLogLines(
            limitData(clean.record(state.data, ['data']), config('maxDataBytes')),
            runLog.dropped()
          ),
          error: safeError,
        };
        // The final record, the job's state and the run's notifications: one transaction with
        // the strapi-db store (spec §19.6). Events go out on strapi.eventHub after it commits.
        await outbox().finishRun({
          store,
          runId,
          patch,
          status,
          base: eventBase({
            status,
            finishedAt: (patch.finishedAt as Date).toISOString(),
            durationMs: patch.durationMs ?? null,
            summary,
            error: safeError,
          }),
        });
        // Spec §6 step 9: the final record is written before the lock is released, so the next
        // holder's run never appears while this one still shows as running.
        await releaseLock();
        active.delete(runId);

        return status === 'failed' || status === 'interrupted'
          ? { runId, status, error }
          : { runId, status };
      })();
      return finishing;
    };

    active.set(runId, {
      jobName: job.name,
      // Spec §10.3 step 2. The first abort reason wins, as for timeouts and lost locks.
      shutDown(reason) {
        if (controller.signal.aborted) return;
        state.shutdownError = reason;
        controller.abort(reason);
      },
      interrupt: () => finish(null),
      settled: settled.then(() => undefined),
    });

    return finish(await settled);
  };

  const start: JobRunner['start'] = async (name, options: StartOptions) => {
    const job = registry().get(name);
    if (!job)
      throw new Error(`job-runs: no job named ${JSON.stringify(String(name))} is registered`);
    const trigger = options?.trigger;
    if (!TRIGGERS.includes(trigger)) {
      throw new Error(`job-runs: trigger must be one of ${TRIGGERS.join(', ')}`);
    }
    const triggeredBy = options.triggeredBy ?? null;
    if (triggeredBy !== null && !(Number.isInteger(triggeredBy) && triggeredBy > 0)) {
      throw new Error('job-runs: triggeredBy must be a positive integer (an admin user ID)');
    }
    if (stopping) {
      throw new RunNotStartedError(
        `job-runs: job "${job.name}" didn't start: Strapi is shutting down`,
        'shutting-down'
      );
    }
    // Throws before bootstrap, before anything is counted.
    const store = runStore();

    // Checked and counted with no await in between, so two calls can't both get through.
    const running = inProgress.get(job.name) ?? 0;
    if (job.overlap !== 'allow' && running > 0) {
      strapi.log.debug(`[job-runs] ${job.name}: not started, a run is in progress in this process`);
      // The run in progress, so the admin can link to it (v0.6.0).
      const current = [...active].find(([, run]) => run.jobName === job.name)?.[0];
      return current
        ? { ran: false, reason: 'running', runId: current }
        : { ran: false, reason: 'running' };
    }
    inProgress.set(job.name, running + 1);
    const finished = () => {
      const left = (inProgress.get(job.name) ?? 1) - 1;
      if (left > 0) inProgress.set(job.name, left);
      else inProgress.delete(job.name);
    };

    // Spec §6 step 2: after the overlap check, a singleton job takes its lock. Not started (and
    // not recorded) when the lock is held elsewhere or the provider is at its limit.
    let lock: LockHandle | null = null;
    if (job.singleton === true) {
      let acquired: Awaited<ReturnType<typeof acquireLock>>;
      try {
        acquired = await acquireLock(job);
      } catch (error) {
        finished();
        throw error;
      }
      if (acquired === null) {
        finished();
        strapi.log.debug(`[job-runs] ${job.name}: not started, its lock is held elsewhere`);
        return { ran: false, reason: 'locked' };
      }
      if (acquired === 'capacity') {
        finished();
        strapi.log.warn(
          `[job-runs] ${job.name}: not started, the lock provider is at its limit (lock-capacity)`
        );
        return { ran: false, reason: 'lock-capacity' };
      }
      lock = acquired;
    }

    const runId = nextId();
    const startedOn = new Date();

    // Saved before the job starts and outside any transaction it uses, so others see it. `save`
    // never rejects: if the store is down, the job still runs.
    await save(`record the start of run ${runId}`, () =>
      store.create({ runId, jobName: job.name, status: 'running', trigger, triggeredBy, instance })
    );

    // Spec §6, "The run-start line": one `info` line per run that starts, with structured fields, for monitoring that
    // reads logs ("did the job run this hour?"; adoption finding A-1). Frozen at 1.0: the message
    // and the `jobRuns` fields are part of the public API. Logged before the run's context exists,
    // so it isn't saved with the run.
    strapi.log.info(`[job-runs] ${job.name} ${runId}: started (${trigger})`, {
      jobRuns: runStartedFields({ jobName: job.name, runId, trigger, instance }),
    });

    const done = execute(job, runId, trigger, store, startedOn, lock)
      .catch(async (error: unknown): Promise<RunOutcome> => {
        // Only a bug in the runner gets here; the job's own errors are part of the outcome. The
        // lock is released anyway (release() is safe to call twice).
        strapi.log.error(`[job-runs] ${job.name} ${runId}: runner error: ${errorText(error)}`);
        await save(`release the lock of run ${runId}`, async () => lock?.release());
        return { runId, status: 'failed', error };
      })
      .finally(finished);
    return { ran: true, runId, done };
  };

  const run: JobRunner['run'] = async (name, options) => {
    const started = await start(name, options);
    if (!started.ran) return started;
    const outcome = await started.done;
    if (outcome.status === 'failed') throw outcome.error;
    return { ran: true, runId: outcome.runId, status: outcome.status };
  };

  /**
   * Spec §10.3 steps 1–6 for the runs in this process: no new runs; abort every active run with a
   * `ShutdownError`; wait up to `graceMs` for them to settle; then write the rest as `interrupted`
   * (saving their log lines first) and release their locks.
   */
  const shutdown = async (graceMs: number) => {
    stopping = true;
    const runs = [...active.entries()];
    if (runs.length === 0) return { interrupted: 0 };
    strapi.log.info(
      `[job-runs] shutting down: stopping ${runs.length} running job(s), waiting up to ${graceMs} ms`
    );
    for (const [, run] of runs) run.shutDown(new ShutdownError(run.jobName));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(runs.map(([, run]) => run.settled)),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, graceMs);
      }),
    ]);
    clearTimeout(timer);
    // Runs that settled have finished themselves (interrupt() returns that same outcome); the
    // rest are cut short now.
    const outcomes = await Promise.all(runs.map(([, run]) => run.interrupt()));
    return { interrupted: outcomes.filter((o) => o.status === 'interrupted').length };
  };

  return {
    start,
    run,
    shutdown,
    runMaintenance: (options) =>
      run(MAINTENANCE_JOB, {
        trigger: options?.triggeredBy ? 'manual' : 'api',
        triggeredBy: options?.triggeredBy ?? null,
      }),
  };
};

/**
 * The structured fields of the run-start line (spec §6, "The run-start line"). A plain object under one key, so the
 * host's log format (JSON in production) keeps them together and can't clash with its own fields.
 */
export const runStartedFields = (run: {
  jobName: string;
  runId: string;
  trigger: RunTrigger;
  instance: string;
}) => ({
  event: 'run.started' as const,
  jobName: run.jobName,
  runId: run.runId,
  trigger: run.trigger,
  instance: run.instance,
});

export default runner;
