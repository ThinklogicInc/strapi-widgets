import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../constants';
import type { JobDefinition, JobRunner } from '../jobs/types';
import { errorText } from '../runtime/best-effort';

/**
 * Strapi cron integration (spec §9, spike S8).
 *
 * - **The plugin checks `server.cron.enabled` itself:** Strapi starts cron whatever the flag
 *   says, so tasks added with `strapi.cron.add` would otherwise run everywhere. Like Strapi, a
 *   missing flag counts as enabled.
 * - **Schedules are checked at registration** (spec §5): `cron.add` only logs an invalid
 *   expression and drops the task, so the task is added and must then appear in `cron.jobs`.
 *   Where scheduled jobs don't run (before bootstrap, or cron disabled) it's removed again.
 * - Tasks are named `job-runs:<job name>`, and removed in `destroy`.
 * - A task starts a run with trigger `schedule` and waits for it. Job errors are part of the run's
 *   outcome, so Strapi's "Cron job failed" log only appears for a bug in the runner.
 */
export const TASK_PREFIX = 'job-runs:';
export const taskName = (jobName: string) => `${TASK_PREFIX}${jobName}`;

export interface Scheduler {
  /** Checks a job's schedule; keeps the task only where scheduled jobs run now. Throws if invalid. */
  register(job: JobDefinition): void;
  /** Called from bootstrap: schedules the jobs registered so far, if cron is enabled here. */
  start(jobs: JobDefinition[]): void;
  /** Removes this plugin's tasks. */
  stop(): void;
  /** Whether scheduled jobs run on this instance. */
  isActive(): boolean;
}

type ScheduledJob = JobDefinition & { schedule: string };

const hasSchedule = (job: JobDefinition): job is ScheduledJob => typeof job.schedule === 'string';

const scheduler = ({ strapi }: { strapi: Core.Strapi }): Scheduler => {
  let active = false;
  const runner = () => strapi.plugin(PLUGIN_ID).service('runner') as JobRunner;
  const cronEnabled = () => strapi.config.get('server.cron.enabled', true) === true;

  const fire = async (jobName: string) => {
    try {
      const started = await runner().start(jobName, { trigger: 'schedule' });
      if (started.ran) await started.done;
    } catch (error) {
      strapi.log.error(
        `[job-runs] ${jobName}: the scheduled run didn't start: ${errorText(error)}`
      );
    }
  };

  const addTask = (job: ScheduledJob) => {
    const name = taskName(job.name);
    strapi.cron.add({
      [name]: { task: () => fire(job.name), options: { rule: job.schedule } },
    });
    if (!strapi.cron.jobs.some((spec) => spec.name === name)) {
      throw new Error(
        `job-runs: job "${job.name}" has an invalid schedule ${JSON.stringify(job.schedule)}`
      );
    }
  };

  return {
    register(job) {
      if (!hasSchedule(job)) return;
      addTask(job);
      if (!active) strapi.cron.remove(taskName(job.name));
    },

    start(jobs) {
      if (!cronEnabled()) {
        strapi.log.info(
          '[job-runs] cron is disabled on this instance (server.cron.enabled), so scheduled jobs ' +
            "don't run here; they can still be started from code"
        );
        return;
      }
      for (const job of jobs) {
        if (hasSchedule(job)) addTask(job);
      }
      active = true;
    },

    stop() {
      active = false;
      const ours = strapi.cron.jobs
        .map((spec) => spec.name)
        .filter((name): name is string => typeof name === 'string' && name.startsWith(TASK_PREFIX));
      for (const name of new Set(ours)) strapi.cron.remove(name);
    },

    isActive: () => active,
  };
};

export default scheduler;
