/**
 * Best-effort store writes (spec §3.5, §6): every provider call is limited to `storeTimeoutMs`,
 * and a failure or timeout is logged and swallowed. Tracking must never break the job.
 */
export interface WarnLogger {
  warn(message: string): void;
}

const MAX_REASON = 500;

export const errorText = (error: unknown) => {
  const text =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : `non-error value: ${String(error)}`;
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text;
};

/** Rejects if `work` hasn't settled after `ms`. The work itself keeps going; we stop waiting. */
export const withTimeout = <T>(work: () => Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    timer.unref?.();
    Promise.resolve()
      .then(work)
      .then(
        (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        }
      );
  });

/**
 * Returns `save(what, work)`, which resolves to `true` when the write finished in time and `false`
 * after logging why it didn't. It never rejects.
 */
export const createBestEffort =
  (log: WarnLogger, timeoutMs: () => number) =>
  async (what: string, work: () => Promise<unknown>): Promise<boolean> => {
    try {
      await withTimeout(work, timeoutMs());
      return true;
    } catch (error) {
      // The provider's error message only; never options or stack traces.
      log.warn(`[job-runs] couldn't ${what}: ${errorText(error)}`);
      return false;
    }
  };
