/**
 * What the admin API returns (spec §11): plain JSON, ISO 8601 dates, no store internals. These
 * shapes are internal to the plugin's admin pages (owner, 2026-12-01) and may change.
 */
import type { Run } from '@thinklogicinc/job-runs-provider-kit';

import type { JobDefinition } from '../jobs/types';

const iso = (value: Date | null) => (value ? value.toISOString() : null);

export const presentJob = (job: JobDefinition) => ({
  name: job.name,
  description: job.description ?? null,
  schedule: job.schedule ?? null,
  singleton: job.singleton === true,
  overlap: job.overlap ?? 'skip',
  timeoutMs: job.timeoutMs ?? null,
  retention: job.retention ?? null,
  /** The plugin's own jobs (`job-runs:maintenance`). */
  internal: job.name.startsWith('job-runs:'),
});

export interface RunFlags {
  /** Running, with no heartbeat for `abandoned.afterIntervals` heartbeats (or already reported). */
  abandoned: boolean;
  /** Running more than `timeoutGraceMs` after its timeout: the job doesn't check `ctx.signal`. */
  overdueAfterTimeout: boolean;
}

export const runFlags = (
  run: Run,
  now: Date,
  settings: { staleAfterMs: number; timeoutGraceMs: number }
): RunFlags => {
  const running = run.status === 'running';
  return {
    abandoned:
      running &&
      (run.error?.name === 'AbandonedError' ||
        now.getTime() - run.heartbeatAt.getTime() > settings.staleAfterMs),
    overdueAfterTimeout:
      running &&
      run.timedOutAt !== null &&
      now.getTime() - run.timedOutAt.getTime() > settings.timeoutGraceMs,
  };
};

/** A run in a list: everything but its `data`. */
export const presentRun = (run: Run, flags: RunFlags, triggeredByName: string | null) => ({
  runId: run.runId,
  jobName: run.jobName,
  status: run.status,
  trigger: run.trigger,
  triggeredBy: run.triggeredBy,
  triggeredByName,
  instance: run.instance,
  startedAt: iso(run.startedAt),
  finishedAt: iso(run.finishedAt),
  heartbeatAt: iso(run.heartbeatAt),
  timedOutAt: iso(run.timedOutAt),
  durationMs: run.durationMs,
  summary: run.summary,
  error: run.error,
  ...flags,
});

/** One run: with its `data` and the number of log lines (`null` when the store can't count). */
export const presentRunDetail = (
  run: Run,
  flags: RunFlags,
  triggeredByName: string | null,
  logCount: number | null
) => ({ ...presentRun(run, flags, triggeredByName), data: run.data, logCount });
