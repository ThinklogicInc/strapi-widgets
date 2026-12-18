import type { LockHandle, LockProvider } from '@thinklogicinc/job-runs-provider-kit';

import {
  type AdvisoryDeps,
  acquired,
  capacityError,
  KEY_ARGS,
  type KnexTransaction,
  keyCollisions,
  openTransaction,
  reason,
} from './shared';

export interface TransactionModeOptions {
  maxConnections: number;
  keepAliveMs: number;
}

/**
 * `postgres-advisory` in `transaction` mode (spec §7, spike S9): one pooled transaction per held
 * lock, kept open until `release()`; commit (or rollback) releases the lock. Works behind
 * PgBouncer transaction pooling, because a transaction stays on one server connection.
 *
 * - **Capped:** at most `maxConnections` lock transactions at once in this process (S9: locks on
 *   every pool connection starve Strapi). The slot is taken before any await, so racing calls
 *   can't both get the last one. Over the cap, `tryAcquire` throws a `lock-capacity` error.
 * - **Keep-alive:** `select 1` in the transaction every `keepAliveMs`. It resets
 *   `idle_in_transaction_session_timeout` and notices a dropped connection. A probe that fails, or
 *   doesn't answer within `keepAliveMs`, fires `lost` and gives the transaction up.
 * - The job's own queries never use the lock transaction: it isn't exposed.
 */
export const createTransactionLock = (
  { knex, log }: AdvisoryDeps,
  { maxConnections, keepAliveMs }: TransactionModeOptions
): LockProvider => {
  /** Lock transactions being opened or held: counted against `maxConnections`. */
  let open = 0;
  let closed = false;
  const held = new Set<{ release(): Promise<void> }>();

  /** Ends a transaction without waiting long: a broken connection may never answer. */
  const end = (trx: KnexTransaction, how: 'commit' | 'rollback') =>
    trx[how]()
      .catch(() => trx.rollback())
      .catch(() => {}); // the connection is gone; Postgres released the lock with it

  return {
    capabilities: { releasedOnCrash: true },

    async tryAcquire(key) {
      if (closed) throw new Error('job-runs: the postgres-advisory lock has been destroyed');
      if (open >= maxConnections) {
        throw capacityError(
          `job-runs: postgres-advisory holds ${open} of maxConnections ${maxConnections} lock transactions`
        );
      }
      open += 1;
      let freed = false;
      const free = () => {
        if (!freed) {
          freed = true;
          open -= 1;
        }
      };

      let trx: KnexTransaction;
      try {
        trx = await openTransaction(knex);
      } catch (error) {
        free();
        throw error;
      }
      try {
        const result = await trx.raw(`select pg_try_advisory_xact_lock(${KEY_ARGS}) as acquired`, [
          key,
        ]);
        if (!acquired(result)) {
          await end(trx, 'rollback');
          free();
          return null;
        }
      } catch (error) {
        void end(trx, 'rollback');
        free();
        throw error;
      }

      const controller = new AbortController();
      let done = false;
      let probing = false;

      const giveUp = (why: string) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        held.delete(handle);
        void end(trx, 'rollback');
        free();
        log.warn(`lost the lock ${key}: ${why}`);
        controller.abort(new Error(`job-runs: the lock connection failed: ${why}`));
      };

      const timer = setInterval(() => {
        if (probing || done) return;
        probing = true;
        const deadline = setTimeout(
          () => giveUp(`no answer to the keep-alive probe within ${keepAliveMs} ms`),
          keepAliveMs
        );
        deadline.unref?.();
        Promise.resolve(trx.raw('select 1'))
          .then(
            () => {},
            (error: unknown) => giveUp(reason(error))
          )
          .finally(() => {
            clearTimeout(deadline);
            probing = false;
          });
      }, keepAliveMs);
      timer.unref?.();

      const handle: LockHandle = {
        lost: controller.signal,
        async release() {
          if (done) return;
          done = true;
          clearInterval(timer);
          held.delete(handle);
          await end(trx, 'commit');
          free();
        },
      };
      held.add(handle);
      return handle;
    },

    keyCollisions: (keys) => keyCollisions(knex, keys),

    async healthCheck() {
      try {
        await knex.raw('select 1');
        return { ok: true };
      } catch (error) {
        return { ok: false, detail: reason(error) };
      }
    },

    async destroy() {
      closed = true;
      await Promise.all([...held].map((handle) => handle.release()));
    },
  };
};
