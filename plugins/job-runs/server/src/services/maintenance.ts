import type { Core } from '@strapi/strapi';
import type {
  LogStore,
  RetentionPolicy,
  Run,
  RunStore,
} from '@thinklogicinc/job-runs-provider-kit';

import {
  type AbandonedConfig,
  abandonedConfig,
  DEAD_RETENTION_DAYS,
  type MaintenanceConfig,
  maintenanceConfig,
  type NotificationsConfig,
  notificationsConfig,
  type RetentionRule,
} from '../config';
import { NOTIFICATION_UID, PLUGIN_ID } from '../constants';
import type { JobContext, JobDefinition, JobRegistry } from '../jobs/types';
import { databaseNow } from '../providers/strapi-db/clock';
import type { Outbox } from './outbox';

/** The plugin's own maintenance job (spec §10.1). The `job-runs:` prefix is reserved for it. */
export const MAINTENANCE_JOB = 'job-runs:maintenance';

/** The error an abandoned run is given (ADR-0010 B31). Its `name` is public, like `TimeoutError`. */
export const ABANDONED_ERROR = 'AbandonedError';

/** Run IDs per `deleteByRunIds` call. */
const DELETE_BATCH = 500;
const DAY_MS = 86_400_000;

/** The maintenance job keeps a week of its own runs: it runs hourly by default. */
const OWN_RETENTION: RetentionRule = { days: 7, maxRuns: 200 };

export interface MaintenanceResult {
  deletedRuns: number;
  /** Delivered notifications past `delivery.retentionDays`, and dead ones past 30 days. */
  prunedNotifications: number;
  leftoverLogLines: number | null;
  abandoned: number;
  markedFailed: number;
}

export interface Maintenance {
  /** The job definition `register()` adds to the registry. */
  definition(): JobDefinition;
  /** One maintenance pass. Throws if a store fails, so the maintenance run is recorded `failed`. */
  run(
    ctx?: Pick<JobContext, 'signal' | 'setData' | 'setSummary' | 'log'>
  ): Promise<MaintenanceResult>;
}

const chunks = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, i * size + size)
  );

/** The retention policy for `RunStore.prune()`: the config default, and each job's own rule. */
export const retentionPolicy = (
  defaults: RetentionRule,
  jobs: readonly JobDefinition[]
): RetentionPolicy => ({
  defaults: { ...defaults },
  perJob: Object.fromEntries(
    jobs.filter((job) => job.retention !== undefined).map((job) => [job.name, { ...job.retention }])
  ),
});

/**
 * How far back log lines can still belong to a kept run: the longest `days` of any rule, plus a
 * day. `null` when some rule has no `days` (it keeps runs by count only), because then any old
 * line may still belong to a kept run, and leftover lines can't be told apart.
 */
export const leftoverCutoff = (policy: RetentionPolicy, now: Date): Date | null => {
  const rules = [policy.defaults, ...Object.values(policy.perJob)];
  if (rules.some((rule) => rule.days === undefined)) return null;
  const longest = Math.max(...rules.map((rule) => rule.days as number));
  return new Date(now.getTime() - (longest + 1) * DAY_MS);
};

const plural = (count: number, one: string, other = `${one}s`) =>
  `${count} ${count === 1 ? one : other}`;

/**
 * Maintenance (spec §10.1): retention, leftover log lines and abandoned runs. Runs as the
 * internal singleton job `job-runs:maintenance` on `maintenance.schedule`, or on demand through
 * `runner.runMaintenance()`.
 */
const maintenance = ({ strapi }: { strapi: Core.Strapi }): Maintenance => {
  const plugin = () => strapi.plugin(PLUGIN_ID);
  const config = <T>(key: string) => plugin().config(key) as T;
  const stores = () => plugin().service('stores') as { runStore(): RunStore; logStore(): LogStore };
  const registry = () => plugin().service('registry') as JobRegistry;
  const outbox = () => plugin().service('outbox') as Outbox;

  /** ADR-0010 B31: an abandoned run is reported once, by giving it an `AbandonedError`. */
  const markAbandoned = async (store: RunStore, run: Run, settings: AbandonedConfig) => {
    const error = {
      name: ABANDONED_ERROR,
      message: `no heartbeat since ${run.heartbeatAt.toISOString()} from instance ${run.instance}`,
    };
    const finishedAt = new Date();
    const durationMs = Math.max(0, finishedAt.getTime() - run.startedAt.getTime());
    await store.update(
      run.runId,
      settings.markFailed ? { status: 'failed', error, finishedAt, durationMs } : { error }
    );
    // With markFailed it counts as a failure for the job's streak and on-change rules.
    await outbox().publish(
      'job-runs.run.abandoned',
      {
        runId: run.runId,
        jobName: run.jobName,
        status: settings.markFailed ? 'failed' : 'running',
        trigger: run.trigger,
        instance: run.instance,
        startedAt: run.startedAt.toISOString(),
        finishedAt: settings.markFailed ? finishedAt.toISOString() : null,
        durationMs: settings.markFailed ? durationMs : null,
        summary: run.summary,
        error,
        adminUrl: null,
      },
      settings.markFailed ? 'record-failure' : 'none'
    );
  };

  const run: Maintenance['run'] = async (ctx) => {
    const runStore = stores().runStore();
    const logStore = stores().logStore();
    const policy = retentionPolicy(config<RetentionRule>('retention'), registry().list());

    // 1–2. Retention: the run store deletes in batches; their log lines follow, in batches.
    const { deletedRunIds } = await runStore.prune(policy);
    for (const batch of chunks(deletedRunIds, DELETE_BATCH)) {
      if (ctx?.signal.aborted) break;
      await logStore.deleteByRunIds(batch);
    }

    // 3. Leftover lines (a run deleted while its lines were still being saved, or a log store
    // that missed a delete), unless the log store expires data itself.
    let leftoverLogLines: number | null = null;
    const cutoff = leftoverCutoff(policy, new Date());
    if (!logStore.capabilities.nativeTtl && logStore.pruneOlderThan && cutoff) {
      leftoverLogLines = await logStore.pruneOlderThan(cutoff);
    }

    // 4. Abandoned runs, by the store's clock (ADR-0010 B5).
    const settings = abandonedConfig(config<Partial<AbandonedConfig>>('abandoned'));
    const thresholdMs = settings.afterIntervals * config<number>('heartbeatIntervalMs');
    const stale = (await runStore.findStale(thresholdMs)).filter(
      (candidate) => candidate.error?.name !== ABANDONED_ERROR
    );
    for (const candidate of stale) {
      if (ctx?.signal.aborted) break;
      await markAbandoned(runStore, candidate, settings);
      ctx?.log.warn(`run ${candidate.runId} of ${candidate.jobName} is abandoned`, {
        heartbeatAt: candidate.heartbeatAt.toISOString(),
        instance: candidate.instance,
      });
    }

    // 5. The notification outbox (spec §19.6): it's always in the Strapi database.
    const delivery = notificationsConfig(
      config<Partial<NotificationsConfig>>('notifications')
    ).delivery;
    const dbNow = (await databaseNow(strapi)).getTime();
    const delivered = await strapi.db.query(NOTIFICATION_UID).deleteMany({
      where: {
        status: 'delivered',
        deliveredAt: { $lt: new Date(dbNow - delivery.retentionDays * DAY_MS) },
      },
    });
    const dead = await strapi.db.query(NOTIFICATION_UID).deleteMany({
      where: { status: 'dead', createdAt: { $lt: new Date(dbNow - DEAD_RETENTION_DAYS * DAY_MS) } },
    });
    const prunedNotifications = (delivered?.count ?? 0) + (dead?.count ?? 0);

    const result: MaintenanceResult = {
      deletedRuns: deletedRunIds.length,
      prunedNotifications,
      leftoverLogLines,
      abandoned: stale.length,
      markedFailed: settings.markFailed ? stale.length : 0,
    };
    ctx?.setData({ ...result });
    ctx?.setSummary(
      `Deleted ${plural(result.deletedRuns, 'run')}` +
        (leftoverLogLines ? ` and ${plural(leftoverLogLines, 'leftover log line')}` : '') +
        (prunedNotifications ? `, ${plural(prunedNotifications, 'old notification')}` : '') +
        (stale.length ? `; ${plural(stale.length, 'abandoned run')}` : '')
    );
    return result;
  };

  return {
    definition: () => ({
      name: MAINTENANCE_JOB,
      description: 'Deletes runs past their retention and reports abandoned runs (job-runs)',
      schedule: maintenanceConfig(config<Partial<MaintenanceConfig>>('maintenance')).schedule,
      singleton: true,
      retention: OWN_RETENTION,
      run: async (ctx) => {
        await run(ctx);
      },
    }),
    run,
  };
};

export default maintenance;
