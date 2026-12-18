import type { LockProvider } from '@thinklogicinc/job-runs-provider-kit';

import type { PostgresAdvisoryOptions } from '../../config';
import { createSessionLock } from './session';
import type { AdvisoryDeps } from './shared';
import { createTransactionLock } from './transaction';

export type { AdvisoryDeps, Knex } from './shared';

/**
 * The built-in `postgres-advisory` lock (spec §7; ADR-0010 B10): `transaction` mode (default)
 * or `session` mode. `poolMax` is the size of Strapi's pool, for transaction mode's startup
 * warning.
 */
export const createPostgresAdvisoryLock = (
  deps: AdvisoryDeps & { poolMax?: number },
  options: PostgresAdvisoryOptions
): LockProvider => {
  if (options.mode === 'session') {
    // One extra connection, however many singleton jobs run; maxConnections doesn't apply.
    return createSessionLock(deps, options);
  }
  const { poolMax } = deps;
  if (poolMax !== undefined && options.maxConnections > poolMax / 2) {
    // S9: when lock transactions hold every pool connection, all other queries wait for
    // acquireConnectionTimeout and then fail.
    deps.log.warn(
      `maxConnections (${options.maxConnections}) is more than half of the database pool ` +
        `(max ${poolMax}): running singleton jobs could leave Strapi short of connections. ` +
        'Lower maxConnections or raise the pool size.'
    );
  }
  return createTransactionLock(deps, options);
};
