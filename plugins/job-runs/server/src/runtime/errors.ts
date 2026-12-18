/**
 * Errors the runner records (spec §6). `name` is what's saved in the run's `error` and is part of
 * the public API, so job code can check `ctx.signal.reason?.name === "TimeoutError"` (or
 * `"LockLostError"`).
 */
export class JobTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(jobName: string, timeoutMs: number) {
    super(`job "${jobName}" didn't finish within its timeoutMs (${timeoutMs} ms)`);
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** A singleton job's lock was lost while it ran (spec §6, §7; ADR-0010 B7). */
export class LockLostError extends Error {
  constructor(jobName: string) {
    super(`job "${jobName}" lost its singleton lock while running`);
    this.name = 'LockLostError';
  }
}

/** Strapi is shutting down: the run was aborted, and recorded as `interrupted` (spec §10.3). */
export class ShutdownError extends Error {
  constructor(jobName: string) {
    super(`job "${jobName}" was stopped because Strapi is shutting down`);
    this.name = 'ShutdownError';
  }
}

/**
 * A run didn't start because its singleton lock couldn't be taken (the lock provider failed or
 * didn't answer; ADR-0010 B21), or because Strapi is shutting down. Nothing was recorded. The
 * admin API answers `503` (`reason` `"lock-failed"` or `"shutting-down"`).
 */
export class RunNotStartedError extends Error {
  readonly reason: 'lock-failed' | 'shutting-down';
  constructor(message: string, reason: 'lock-failed' | 'shutting-down') {
    super(message);
    this.name = 'RunNotStartedError';
    this.reason = reason;
  }
}
