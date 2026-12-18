import type { Core } from '@strapi/strapi';
import type { RunPatch, RunStore } from '@thinklogicinc/job-runs-provider-kit';

import { type NotificationsConfig, notificationsConfig } from '../config';
import { JOB_STATE_TABLE, JOB_STATE_UID, NOTIFICATION_UID, PLUGIN_ID } from '../constants';
import type { JobRunEvent, JobRunEventData, JobRunEventType, RunStatus } from '../jobs/types';
import { databaseNow } from '../providers/strapi-db/clock';
import { errorText, withTimeout } from '../runtime/best-effort';
import { createUlidGenerator } from '../runtime/ulid';
import type { RunEvents } from './events';

/** A run event's data, before the outbox adds the failure streak. */
export type EventBase = Omit<JobRunEventData, 'consecutiveFailures'>;

/** How an event affects the job's state (`job_runs_job_state`). */
type Outcome = 'succeeded' | 'failed' | null;

interface JobState {
  lastOutcome: Outcome;
  consecutiveFailures: number;
}

export interface Outbox {
  /**
   * A run's final record and what follows from it (spec §6 step 9, §19.6): the job's state, the
   * run events (`failed` or `succeeded`, `recovered` after a failure, `interrupted`), and one
   * outbox row per routed notifier. With the built-in `strapi-db` run store all of it is one
   * database transaction: a notification exists if and only if the run was saved. With another
   * run store the run is saved first, and the rest right after (best-effort). Events go out on
   * `strapi.eventHub` after the commit. Never throws: a failure is logged.
   */
  finishRun(input: {
    store: RunStore;
    runId: string;
    patch: RunPatch;
    status: RunStatus;
    base: EventBase;
  }): Promise<void>;
  /**
   * An event outside a run's final write: `timed-out` (the run still going; it counts the run as
   * failing without recording it yet) and `abandoned` (with `markFailed`, recorded as a failure).
   */
  publish(
    type: JobRunEventType,
    base: EventBase,
    effect: 'record-failure' | 'peek-failure' | 'none'
  ): Promise<void>;
  /** Called after notifications were enqueued here, so the dispatcher can start straight away. */
  onEnqueued(listener: () => void): void;
}

const MAX_STREAK = 100;

/**
 * Which rules route `event` for `jobName`, and to which notifiers, given the job's previous
 * outcome (spec §19.5): rules are opt-in; `on-change` (default) sends `failed` only when the job
 * starts failing; `every` sends every matching event. One row per notifier per event: a second
 * rule routing the same event to the same notifier adds nothing (ADR-0010 B36).
 */
export const route = (
  settings: NotificationsConfig,
  event: JobRunEvent,
  previous: Outcome
): Array<{ rule: string; notifier: string }> => {
  if (!settings.enabled) return [];
  const routed = new Map<string, string>();
  for (const rule of settings.rules) {
    if (!rule.events.includes(event.type)) continue;
    if (rule.jobs !== '*' && !rule.jobs.includes(event.subject)) continue;
    const policy = rule.policy ?? 'on-change';
    if (policy === 'on-change' && event.type === 'job-runs.run.failed' && previous === 'failed') {
      continue; // already failing: one message when it starts, not one per run
    }
    for (const notifier of rule.notifiers) {
      if (!routed.has(notifier)) routed.set(notifier, rule.name);
    }
  }
  return [...routed].map(([notifier, rule]) => ({ rule, notifier }));
};

/** The events a finished run produces, given the job's previous outcome. */
export const eventsFor = (status: RunStatus, previous: Outcome): JobRunEventType[] => {
  if (status === 'failed') return ['job-runs.run.failed'];
  if (status === 'interrupted') return ['job-runs.run.interrupted'];
  if (status === 'succeeded') {
    return previous === 'failed'
      ? ['job-runs.run.succeeded', 'job-runs.run.recovered']
      : ['job-runs.run.succeeded'];
  }
  return []; // skipped
};

const outcomeOf = (status: RunStatus): Outcome =>
  status === 'failed' ? 'failed' : status === 'succeeded' ? 'succeeded' : null;

type Knex = Core.Strapi['db']['connection'];

/**
 * The notification outbox (spec §19.6): the only place run events are produced, so the outbox,
 * the job state and `strapi.eventHub` always agree. The plugin-owned tables are always in the
 * Strapi database.
 */
const outbox = ({ strapi }: { strapi: Core.Strapi }): Outbox => {
  const plugin = () => strapi.plugin(PLUGIN_ID);
  const settings = () =>
    notificationsConfig(plugin().config('notifications') as Partial<NotificationsConfig>);
  const events = () => plugin().service('events') as RunEvents;
  const storeTimeoutMs = () => plugin().config('storeTimeoutMs') as number;
  const builtInRunStore = () =>
    (plugin().config('runStore') as { provider: string }).provider === 'strapi-db';
  const nextId = createUlidGenerator();
  const listeners: Array<() => void> = [];

  const table = (trx: Knex, name: string) => {
    const schema = (
      strapi.db as unknown as { getSchemaName?(): string | undefined }
    ).getSchemaName?.();
    const query = trx(name);
    return schema ? query.withSchema(schema) : query;
  };

  const readState = async (jobName: string): Promise<JobState> => {
    const row = (await strapi.db.query(JOB_STATE_UID).findOne({ where: { jobName } })) as {
      lastOutcome: Outcome;
      consecutiveFailures: number;
    } | null;
    return {
      lastOutcome: row?.lastOutcome ?? null,
      consecutiveFailures: row?.consecutiveFailures ?? 0,
    };
  };

  /** Upserts the job's state (`ON CONFLICT`), so two runs finishing at once can't collide. */
  const writeState = async (trx: Knex, jobName: string, runId: string, state: JobState) => {
    const row = {
      job_name: jobName,
      last_outcome: state.lastOutcome,
      consecutive_failures: state.consecutiveFailures,
      last_run_id: runId,
      updated_at: new Date(),
    };
    await table(trx, JOB_STATE_TABLE)
      .insert(row)
      .onConflict('job_name')
      .merge(['last_outcome', 'consecutive_failures', 'last_run_id', 'updated_at']);
  };

  const next = (state: JobState, outcome: Outcome): JobState => {
    if (outcome === 'failed') {
      return {
        lastOutcome: 'failed',
        consecutiveFailures: Math.min(state.consecutiveFailures + 1, MAX_STREAK),
      };
    }
    if (outcome === 'succeeded') return { lastOutcome: 'succeeded', consecutiveFailures: 0 };
    return state;
  };

  /**
   * When new notifications are due, read **before** a transaction opens: SQLite's pool has one
   * connection, which the transaction holds, so a clock query inside it would wait forever.
   */
  const dueAt = async () => (settings().enabled ? databaseNow(strapi) : new Date());

  /** Builds the events and their outbox rows, inside the caller's transaction. */
  const enqueue = async (
    types: JobRunEventType[],
    base: EventBase,
    streak: number,
    previous: Outcome,
    now: Date
  ) => {
    const config = settings();
    const built = types.map((type) =>
      events().createEvent(type, { ...base, consecutiveFailures: streak })
    );
    const rows = [];
    for (const event of built) {
      for (const { rule, notifier } of route(config, event, previous)) {
        rows.push({
          notificationId: nextId(),
          notifier,
          rule,
          event,
          status: 'pending',
          attempts: 0,
          nextAttemptAt: now,
          createdAt: now,
        });
      }
    }
    if (rows.length > 0) await strapi.db.query(NOTIFICATION_UID).createMany({ data: rows });
    return { built, enqueued: rows.length };
  };

  const after = (result: { built: JobRunEvent[]; enqueued: number } | null) => {
    if (!result) return;
    for (const event of result.built) events().emitEvent(event);
    if (result.enqueued > 0) for (const listener of listeners) listener();
  };

  const recordOutcome = async (
    trx: Knex,
    runId: string,
    status: RunStatus,
    base: EventBase,
    now: Date
  ) => {
    const before = await readState(base.jobName);
    const outcome = outcomeOf(status);
    const state = next(before, outcome);
    if (outcome !== null) await writeState(trx, base.jobName, runId, state);
    const streak = status === 'failed' ? state.consecutiveFailures : 0;
    return enqueue(
      eventsFor(status, before.lastOutcome),
      { ...base, status },
      streak,
      before.lastOutcome,
      now
    );
  };

  return {
    async finishRun({ store, runId, patch, status, base }) {
      try {
        const result = await withTimeout(async () => {
          // Read before the transaction: on SQLite the pool's one connection is the transaction's.
          const now = await dueAt();
          if (builtInRunStore()) {
            // One transaction: the run's final record, its job state and its notifications.
            return strapi.db.transaction(async ({ trx }: { trx: Knex }) => {
              await store.update(runId, patch);
              return recordOutcome(trx, runId, status, base, now);
            });
          }
          await store.update(runId, patch);
          return strapi.db.transaction(async ({ trx }: { trx: Knex }) =>
            recordOutcome(trx, runId, status, base, now)
          );
        }, storeTimeoutMs());
        after(result);
      } catch (error) {
        strapi.log.warn(`[job-runs] couldn't save the result of run ${runId}: ${errorText(error)}`);
      }
    },

    async publish(type, base, effect) {
      try {
        const now = await dueAt();
        const result = await withTimeout(
          () =>
            strapi.db.transaction(async ({ trx }: { trx: Knex }) => {
              const before = await readState(base.jobName);
              let streak = 0;
              if (effect === 'record-failure') {
                const state = next(before, 'failed');
                await writeState(trx, base.jobName, base.runId, state);
                streak = state.consecutiveFailures;
              } else if (effect === 'peek-failure') {
                streak = next(before, 'failed').consecutiveFailures;
              }
              return enqueue([type], base, streak, before.lastOutcome, now);
            }),
          storeTimeoutMs()
        );
        after(result);
      } catch (error) {
        strapi.log.warn(
          `[job-runs] couldn't record ${type} for run ${base.runId}: ${errorText(error)}`
        );
      }
    },

    onEnqueued(listener) {
      listeners.push(listener);
    },
  };
};

export default outbox;
