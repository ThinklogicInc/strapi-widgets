import { describe, expect, it, vi } from 'vitest';

import { POSTGRES_ADVISORY_DEFAULTS } from '../../config';
import { createPostgresAdvisoryLock, type Knex } from './index';

/** Creating a provider runs no query, so a stand-in Knex is enough here. */
const deps = (poolMax?: number) => ({
  knex: {} as Knex,
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  poolMax,
});

describe('postgres-advisory (spec §7)', () => {
  it('warns when transaction mode may take more than half of the pool', () => {
    const d = deps(4);
    createPostgresAdvisoryLock(d, { ...POSTGRES_ADVISORY_DEFAULTS, maxConnections: 3 });
    expect(d.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('maxConnections (3) is more than half of the database pool (max 4)')
    );
  });

  it('does not warn within half of the pool', () => {
    const d = deps(10);
    createPostgresAdvisoryLock(d, POSTGRES_ADVISORY_DEFAULTS);
    expect(d.log.warn).not.toHaveBeenCalled();
  });

  it('ignores maxConnections in session mode (one connection in all)', () => {
    const d = deps(2);
    const lock = createPostgresAdvisoryLock(d, {
      ...POSTGRES_ADVISORY_DEFAULTS,
      mode: 'session',
      maxConnections: 100,
    });
    expect(d.log.warn).not.toHaveBeenCalled();
    expect(lock.capabilities.releasedOnCrash).toBe(true);
  });
});
