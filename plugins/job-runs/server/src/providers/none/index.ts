import type { LockHandle, LockProvider } from '@thinklogicinc/job-runs-provider-kit';

/**
 * The built-in `none` lock (spec §7): always acquires, so a singleton job behaves like any other.
 * Used by `auto` when the database isn't Postgres (SQLite has one writer per file, and MySQL
 * waits until after 1.0). The `lock` service warns once when singleton jobs are registered.
 * Exempt from the lock conformance suite, which checks exclusion (ADR-0010 B23).
 */
export const createNoneLock = (): LockProvider => ({
  capabilities: { releasedOnCrash: true },
  async tryAcquire(): Promise<LockHandle> {
    // A signal that never fires: nothing is held, so nothing can be lost.
    return { lost: new AbortController().signal, release: async () => {} };
  },
});
