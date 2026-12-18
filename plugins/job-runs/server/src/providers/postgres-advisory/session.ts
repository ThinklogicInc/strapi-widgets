import type { LockHandle, LockProvider } from '@thinklogicinc/job-runs-provider-kit';

import {
  discard,
  giveBack,
  queryOn,
  type RawConnection,
  takeConnection,
} from '../../adapters/knex-connection';
import { type AdvisoryDeps, acquired, KEY_ARGS, keyCollisions, reason } from './shared';

export interface SessionModeOptions {
  keepAliveMs: number;
}

interface Holder {
  /** `pending` while `tryAcquire` runs, so a second call for the key is refused at once. */
  state: 'pending' | 'held';
  controller: AbortController;
}

/**
 * `postgres-advisory` in `session` mode (spec §7, spike S9b): **one** connection, taken from the
 * pool on the first acquire and kept, holds session-level locks for every running singleton job.
 * Not for PgBouncer transaction pooling: the lock and the unlock could reach different server
 * connections (the README says so).
 *
 * - **In-process guard:** session locks are re-entrant (S9b), so a key this process holds, or is
 *   acquiring, is refused here before Postgres is asked.
 * - **Unlock on release.** If an unlock fails or returns false, or a keep-alive probe fails or
 *   gets no answer within `keepAliveMs`, the connection is ended and replaced: Postgres releases
 *   every lock it held, and `lost` fires for every holder.
 * - **Keep-alive:** `select 1` every `keepAliveMs` while the connection is kept; it resets
 *   `idle_session_timeout`.
 * - **One query at a time** on the lock connection (v0.9.0): acquires, unlocks, the keep-alive
 *   probe and the health check wait their turn. node-postgres deprecates a second `query()` while
 *   one is running and pg 9 removes its internal queue, so the provider keeps its own.
 */
export const createSessionLock = (
  { knex, log }: AdvisoryDeps,
  { keepAliveMs }: SessionModeOptions
): LockProvider => {
  const holders = new Map<string, Holder>();
  /** The lock connection, or the promise of it while it's being taken. */
  let connection: Promise<RawConnection> | null = null;
  /** Bumped on every recycle, so a result from an old connection is never trusted. */
  let generation = 0;
  let timer: NodeJS.Timeout | undefined;
  let probing = false;
  let closed = false;
  /**
   * The end of the lock connection's query queue. Settles when the last queued query has; reset on
   * every recycle, so a new connection never waits behind a stuck query on the old one.
   */
  let queue: Promise<unknown> = Promise.resolve();

  /** Runs one query on the lock connection after the queries queued before it have settled. */
  const serial = (conn: RawConnection, sql: string, bindings?: string[]) => {
    const run = () => queryOn(knex, conn, sql, bindings);
    const next = queue.then(run, run);
    queue = next.then(
      () => {},
      () => {}
    );
    return next;
  };

  /**
   * Ends the current connection (releasing all its session locks) and fires `lost` for every
   * holder. The next acquire takes a fresh connection.
   */
  const recycle = (why: string) => {
    const current = connection;
    if (!current) return;
    connection = null;
    generation += 1;
    queue = Promise.resolve();
    clearInterval(timer);
    timer = undefined;
    const lost = [...holders].filter(([, holder]) => holder.state === 'held');
    for (const [key, holder] of lost) {
      holders.delete(key);
      holder.controller.abort(new Error(`job-runs: the lock connection failed: ${why}`));
    }
    if (lost.length > 0) {
      log.warn(`lost ${lost.length} lock(s) (${lost.map(([key]) => key).join(', ')}): ${why}`);
    }
    void current.then(
      (conn) => discard(knex, conn, why),
      () => {} // it was never taken
    );
  };

  const keepAlive = () => {
    if (timer) return;
    timer = setInterval(() => {
      const current = connection;
      if (!current || probing) return;
      probing = true;
      const at = generation;
      const deadline = setTimeout(() => {
        if (at === generation)
          recycle(`no answer to the keep-alive probe within ${keepAliveMs} ms`);
      }, keepAliveMs);
      deadline.unref?.();
      current
        .then((conn) => serial(conn, 'select 1'))
        .then(
          () => {},
          (error: unknown) => {
            if (at === generation) recycle(reason(error));
          }
        )
        .finally(() => {
          clearTimeout(deadline);
          probing = false;
        });
    }, keepAliveMs);
    timer.unref?.();
  };

  const lockConnection = () => {
    if (!connection) {
      const taking = takeConnection(knex);
      connection = taking;
      // If taking fails, forget it so the next acquire tries again.
      taking.catch(() => {
        if (connection === taking) connection = null;
      });
      keepAlive();
    }
    return connection;
  };

  const unlock = async (key: string, at: number) => {
    const current = connection;
    if (at !== generation || !current) return; // that connection is gone, and its locks with it
    try {
      const result = await serial(
        await current,
        `select pg_advisory_unlock(${KEY_ARGS}) as acquired`,
        [key]
      );
      // `acquired` here means "was unlocked"; false means Postgres didn't think we held it.
      if (!acquired(result) && at === generation) recycle(`unlocking ${key} returned false`);
    } catch (error) {
      if (at === generation) recycle(`unlocking ${key} failed: ${reason(error)}`);
    }
  };

  return {
    capabilities: { releasedOnCrash: true },

    async tryAcquire(key) {
      if (closed) throw new Error('job-runs: the postgres-advisory lock has been destroyed');
      if (holders.has(key)) return null; // the in-process guard: session locks are re-entrant
      const holder: Holder = { state: 'pending', controller: new AbortController() };
      holders.set(key, holder);
      const at = generation;
      let result: unknown;
      try {
        const conn = await lockConnection();
        result = await serial(conn, `select pg_try_advisory_lock(${KEY_ARGS}) as acquired`, [key]);
      } catch (error) {
        holders.delete(key);
        if (at === generation) recycle(`acquiring ${key} failed: ${reason(error)}`);
        throw error;
      }
      if (at !== generation) {
        // The connection was replaced while we waited: whatever it said no longer holds.
        holders.delete(key);
        throw new Error(`job-runs: the lock connection was replaced while acquiring ${key}`);
      }
      if (!acquired(result)) {
        holders.delete(key);
        return null;
      }
      holder.state = 'held';

      let done = false;
      const handle: LockHandle = {
        lost: holder.controller.signal,
        async release() {
          if (done) return;
          done = true;
          if (holders.get(key) !== holder) return; // already lost, with its connection
          holders.delete(key);
          await unlock(key, at);
        },
      };
      return handle;
    },

    keyCollisions: (keys) => keyCollisions(knex, keys),

    async healthCheck() {
      try {
        const current = connection;
        if (current) await serial(await current, 'select 1');
        else await knex.raw('select 1');
        return { ok: true };
      } catch (error) {
        return { ok: false, detail: reason(error) };
      }
    },

    async destroy() {
      closed = true;
      clearInterval(timer);
      timer = undefined;
      const current = connection;
      if (!current) return;
      const at = generation;
      const keys = [...holders].filter(([, h]) => h.state === 'held').map(([key]) => key);
      holders.clear();
      for (const key of keys) await unlock(key, at);
      if (at !== generation) return; // an unlock failed and the connection was discarded
      connection = null;
      const conn = await current.catch(() => null);
      // A keep-alive probe may still be running: the pool must get the connection back idle.
      await queue;
      if (conn) await giveBack(knex, conn).catch(() => discard(knex, conn, 'destroyed'));
    },
  };
};
