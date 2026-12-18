import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import { StoreUnavailable } from '../api/context';
import { InputError } from '../api/validate';
import { type Ctx, handle } from './handle';

const ctx = () =>
  ({
    params: {},
    query: {},
    state: {},
    status: 200,
    body: undefined,
    badRequest: vi.fn(),
    notFound: vi.fn(),
  }) as unknown as Ctx & { badRequest: ReturnType<typeof vi.fn> };

const strapi = { log: { warn: vi.fn() } } as unknown as Core.Strapi;

describe('admin API error handling (spec §11)', () => {
  it('turns bad input into 400 naming the field', async () => {
    const c = ctx();
    await handle(strapi, async () => {
      throw new InputError('limit', 'limit must be an integer from 1 to 100');
    })(c);
    expect(c.badRequest).toHaveBeenCalledWith('limit must be an integer from 1 to 100', {
      field: 'limit',
    });
  });

  it('turns an invalid cursor from a store into 400', async () => {
    const c = ctx();
    await handle(strapi, async () => {
      throw Object.assign(new Error('job-runs: invalid page cursor'), { code: 'invalid-cursor' });
    })(c);
    expect(c.badRequest).toHaveBeenCalledWith('cursor must be a cursor from a previous page', {
      field: 'cursor',
    });
  });

  it('turns a store that doesn’t answer into 503, logging the reason but never returning it', async () => {
    const c = ctx();
    await handle(strapi, async () => {
      throw new StoreUnavailable('run store', new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    })(c);
    expect(c.status).toBe(503);
    expect(c.body).toEqual({
      data: null,
      error: {
        status: 503,
        name: 'ServiceUnavailableError',
        message: "job-runs: the run store isn't answering",
        details: {},
      },
    });
    expect(JSON.stringify(c.body)).not.toContain('10.0.0.5');
    expect(strapi.log.warn).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  it('leaves anything else to Strapi (500, logged by Strapi)', async () => {
    await expect(
      handle(strapi, async () => {
        throw new Error('bug');
      })(ctx())
    ).rejects.toThrow('bug');
  });
});
