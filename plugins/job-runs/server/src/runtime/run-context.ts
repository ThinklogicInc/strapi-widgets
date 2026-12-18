import { AsyncLocalStorage } from 'node:async_hooks';

import type { RunLog } from './run-log';
import type { Sanitizer } from './sanitize';

/**
 * The run a piece of code is running in (spec §8 item 1). The runner starts each job inside its
 * own scope, so everything the job calls, awaits or schedules sees that run, and two runs never
 * see each other's.
 */
export interface RunScope {
  runId: string;
  jobName: string;
  log: RunLog;
  /** Removes sensitive values from a line's context (the run's sanitizer). */
  sanitizer: Sanitizer;
  /** The job's `captureStack` setting: whether stack traces in captured lines are kept. */
  captureStack: boolean;
}

/**
 * One store for the whole process. The package ships a CommonJS and an ES module build of the
 * server entry: Strapi `require`s one, and host code that `import`s `captureLog` or
 * `getCurrentRun` may load the other. Both must see the same runs, so the store lives in one
 * process-wide slot rather than in each copy's module scope.
 */
const STORAGE_KEY = Symbol.for('job-runs.run-context');
const slot = globalThis as typeof globalThis & { [STORAGE_KEY]?: AsyncLocalStorage<RunScope> };
slot[STORAGE_KEY] ??= new AsyncLocalStorage<RunScope>();
const storage: AsyncLocalStorage<RunScope> = slot[STORAGE_KEY];

/** Runs `fn` inside the run's scope. */
export const runInScope = <T>(scope: RunScope, fn: () => T): T => storage.run(scope, fn);

/**
 * Runs `fn` outside any run's scope: for the plugin's own work during a run (saving log batches),
 * so its own log lines are never captured into the run.
 */
export const outsideRun = <T>(fn: () => T): T => storage.exit(fn);

/** The scope of the run this code belongs to, or `undefined` outside any run. */
export const currentScope = (): RunScope | undefined => storage.getStore();

/** What `getCurrentRun()` returns: enough to tell which run this is, nothing to change it. */
export interface CurrentRun {
  runId: string;
  jobName: string;
}

/**
 * The job run the calling code belongs to, or `null` outside any run (spec §8). Works in
 * anything the job awaits or schedules, however deeply nested.
 */
export const getCurrentRun = (): CurrentRun | null => {
  const scope = storage.getStore();
  return scope ? { runId: scope.runId, jobName: scope.jobName } : null;
};
