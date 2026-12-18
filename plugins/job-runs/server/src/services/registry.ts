import type { Core } from '@strapi/strapi';

import { checkRetention, isIntegerBetween, MAX_TIMER_MS } from '../config';
import { PLUGIN_ID } from '../constants';
import type { JobDefinition, JobRegistry } from '../jobs/types';
import type { LockService } from './lock';
import type { Scheduler } from './scheduler';

/**
 * Job definitions by name (spec §5). Jobs can be registered from the host's `register()` or
 * `bootstrap()`, or later. Every problem throws at registration, naming the job.
 *
 * A `schedule` is checked against Strapi cron here, and the job is scheduled straight away when
 * it's registered after bootstrap on an instance with cron enabled (spec §9, the `scheduler`).
 * Singleton jobs registered after bootstrap are checked against the lock (spec §7).
 */
export const JOB_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_JOB_NAME = 100;
const RESERVED_PREFIX = 'job-runs:';
const MAX_DESCRIPTION = 1000;

const KNOWN_KEYS = [
  'name',
  'description',
  'schedule',
  'singleton',
  'overlap',
  'timeoutMs',
  'captureStack',
  'retention',
  'run',
];
/** Options from later versions. Rejected, so a job never silently runs without them. */
const LATER_KEYS: string[] = [];

const shown = (name: unknown) =>
  typeof name === 'string' ? JSON.stringify(name.slice(0, MAX_JOB_NAME + 10)) : 'without a name';

/**
 * Checks a job definition. `internal` is for the plugin's own jobs (`job-runs:maintenance`): their
 * names must carry the reserved prefix, which adopters' jobs can't use.
 */
export const validateJob = (job: unknown, { internal = false } = {}): JobDefinition => {
  if (typeof job !== 'object' || job === null || Array.isArray(job)) {
    throw new Error('job-runs: register() needs a job definition object');
  }
  const def = job as Record<string, unknown>;
  const { name } = def;
  const fail = (problem: string): never => {
    throw new Error(`job-runs: job ${shown(name)} ${problem}`);
  };

  if (typeof name !== 'string' || name === '') fail('needs a name');
  const jobName = name as string;
  if (internal !== jobName.startsWith(RESERVED_PREFIX)) {
    fail(
      internal
        ? `must start with "${RESERVED_PREFIX}"`
        : `uses the reserved prefix "${RESERVED_PREFIX}"`
    );
  }
  if (jobName.length > MAX_JOB_NAME) fail(`has a name longer than ${MAX_JOB_NAME} characters`);
  const ownName = internal ? jobName.slice(RESERVED_PREFIX.length) : jobName;
  if (!JOB_NAME_PATTERN.test(ownName)) {
    fail('has an invalid name: use lowercase letters, digits and single hyphens (kebab-case)');
  }

  for (const key of Object.keys(def)) {
    if (LATER_KEYS.includes(key))
      fail(`uses "${key}", which this version of job-runs doesn't support yet`);
    if (!KNOWN_KEYS.includes(key)) fail(`has an unknown option "${key}"`);
  }
  if (typeof def.run !== 'function') fail('needs a run(ctx) function');
  if (
    def.description !== undefined &&
    (typeof def.description !== 'string' || def.description.length > MAX_DESCRIPTION)
  ) {
    fail(`has a description that isn't a string of at most ${MAX_DESCRIPTION} characters`);
  }
  if (
    def.schedule !== undefined &&
    (typeof def.schedule !== 'string' || def.schedule.trim() === '')
  ) {
    fail("has a schedule that isn't a cron expression string");
  }
  if (def.singleton !== undefined && typeof def.singleton !== 'boolean') {
    fail("has a singleton that isn't true or false");
  }
  if (def.overlap !== undefined && def.overlap !== 'skip' && def.overlap !== 'allow') {
    fail('has overlap set to something other than "skip" or "allow"');
  }
  if (def.timeoutMs !== undefined && !isIntegerBetween(def.timeoutMs, 1, MAX_TIMER_MS)) {
    fail(`has a timeoutMs that isn't an integer from 1 to ${MAX_TIMER_MS}`);
  }
  if (def.captureStack !== undefined && typeof def.captureStack !== 'boolean') {
    fail("has a captureStack that isn't true or false");
  }
  if (def.retention !== undefined) {
    try {
      checkRetention('retention', def.retention);
    } catch (error) {
      fail(
        `has an invalid retention: ${(error as Error).message.replace(/^job-runs: config\./, '')}`
      );
    }
  }
  return def as unknown as JobDefinition;
};

/** The registry as the plugin itself sees it: adopters' `JobRegistry`, plus the plugin's own jobs. */
export interface InternalRegistry extends JobRegistry {
  /** Registers a plugin job (`job-runs:` name). Not part of the public API. */
  registerInternal(job: JobDefinition): void;
}

const registry = ({ strapi }: { strapi: Core.Strapi }): InternalRegistry => {
  const jobs = new Map<string, JobDefinition>();
  const scheduler = () => strapi.plugin(PLUGIN_ID).service('scheduler') as Scheduler;
  const lock = () => strapi.plugin(PLUGIN_ID).service('lock') as LockService;

  const add = (def: JobDefinition) => {
    if (jobs.has(def.name)) {
      throw new Error(`job-runs: job "${def.name}" is already registered`);
    }
    // A frozen copy: changing the object afterwards doesn't change the registered job.
    const frozen = Object.freeze({ ...def });
    scheduler().register(frozen); // throws for an invalid schedule, before anything is kept
    jobs.set(def.name, frozen);
    return frozen;
  };

  return {
    /** The plugin's own jobs (`job-runs:` names), registered from `register()`. */
    registerInternal(job: JobDefinition) {
      add(validateJob(job, { internal: true }));
    },

    register(job) {
      const frozen = add(validateJob(job));
      // After bootstrap, a singleton job is checked against the lock now (the none warning, key
      // collisions); before it, bootstrap checks every job. The check only logs, never throws.
      if (frozen.singleton && lock().ready()) {
        void lock().checkJobs([...jobs.values()], frozen);
      }
    },

    get(name) {
      return jobs.get(name);
    },

    list() {
      return [...jobs.values()];
    },
  };
};

export default registry;
