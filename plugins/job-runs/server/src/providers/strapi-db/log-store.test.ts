import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import { createStrapiDbLogStore } from './log-store';

const strapiWith = (findOne: () => Promise<unknown>) =>
  ({
    db: { dialect: { client: 'postgres' }, query: () => ({ findOne }) },
  }) as unknown as Core.Strapi;

describe('strapi-db log store healthCheck (v0.8.1 review F-040-1)', () => {
  it('is ok when one row can be read from the log table', async () => {
    const findOne = vi.fn(async () => null);
    const store = createStrapiDbLogStore(strapiWith(findOne));
    expect(await store.healthCheck?.()).toEqual({ ok: true });
    expect(findOne).toHaveBeenCalledWith({ select: ['id'] });
  });

  it('reports the error instead of throwing when the read fails', async () => {
    const store = createStrapiDbLogStore(
      strapiWith(async () => {
        throw new Error('relation "job_runs_log_entries" does not exist');
      })
    );
    expect(await store.healthCheck?.()).toEqual({
      ok: false,
      detail: 'relation "job_runs_log_entries" does not exist',
    });
  });
});
