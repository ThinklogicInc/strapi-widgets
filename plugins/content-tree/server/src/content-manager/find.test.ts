import * as qs from 'qs';
import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '../utils/errors';
import { createContentManagerFind } from './find';

/**
 * A request object that behaves like Strapi's: the `query` accessor lives on the prototype, the
 * setter serializes to a query string and the getter parses it with `arrayLimit: 100`.
 */
const makeCtx = (querystring = 'type=x') => {
  const proto = {};
  Object.defineProperty(proto, 'query', {
    configurable: false,
    enumerable: true,
    get(this: any) {
      return qs.parse(this.querystring, { arrayLimit: 100 });
    },
    set(this: any, value: object) {
      this.querystring = qs.stringify(value);
    },
  });
  const request = Object.create(proto);
  request.querystring = querystring;
  return { request, params: { folderId: 'root' }, state: {}, status: 200, body: undefined as any };
};

const makeStrapi = (find: (ctx: any) => Promise<void>) =>
  ({ plugin: () => ({ controller: () => ({ find }) }) }) as any;

describe('createContentManagerFind', () => {
  it('passes large id lists through unchanged and restores the request afterwards', async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `id${index}`);
    let seen: any;
    let seenModel: string | undefined;
    const ctx = makeCtx();
    const find = createContentManagerFind(
      makeStrapi(async (c) => {
        seen = c.request.query;
        seenModel = c.params.model;
        c.body = { results: [{ documentId: 'a' }], pagination: { total: 1 } };
      }),
      ctx
    );

    const body = await find('api::page.page', { filters: { documentId: { $notIn: ids } } });

    expect(Array.isArray(seen.filters.documentId.$notIn)).toBe(true);
    expect(seen.filters.documentId.$notIn).toHaveLength(150);
    expect(seenModel).toBe('api::page.page');
    expect(body.results).toHaveLength(1);
    // restored: the original query string is parsed again and params are back
    expect(ctx.request.query).toEqual({ type: 'x' });
    expect(ctx.params).toEqual({ folderId: 'root' });
  });

  it('gives every call its own query object', async () => {
    const seen: any[] = [];
    const ctx = makeCtx();
    const find = createContentManagerFind(
      makeStrapi(async (c) => {
        c.request.query.tagged = true; // the Content Manager annotates the object it receives
        seen.push(c.request.query);
        c.body = { results: [] };
      }),
      ctx
    );
    const query = { page: 1 };
    await find('api::a.a', query);
    await find('api::b.b', query);
    expect(seen[0]).not.toBe(seen[1]);
    expect(query).toEqual({ page: 1 });
  });

  it('turns a Content Manager 403 into a ForbiddenError and still restores the request', async () => {
    const ctx = makeCtx();
    const find = createContentManagerFind(
      makeStrapi(async (c) => {
        c.status = 403;
      }),
      ctx
    );
    await expect(find('api::page.page', {})).rejects.toBeInstanceOf(ForbiddenError);
    expect(ctx.request.query).toEqual({ type: 'x' });
  });

  it('returns an empty result when the controller produced no list body', async () => {
    const ctx = makeCtx();
    const find = createContentManagerFind(
      makeStrapi(async () => undefined),
      ctx
    );
    expect(await find('api::page.page', {})).toEqual({ results: [] });
  });
});
