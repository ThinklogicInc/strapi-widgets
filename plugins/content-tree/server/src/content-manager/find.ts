import type { Core } from '@strapi/strapi';

import { ForbiddenError } from '../utils/errors';

export interface ContentManagerPage {
  results: any[];
  pagination?: { page?: number; pageSize?: number; pageCount?: number; total: number };
}

/** Lists entries of one content type exactly as the Content Manager list view would. */
export type ContentManagerFind = (
  uid: string,
  query: Record<string, unknown>
) => Promise<ContentManagerPage>;

/**
 * Returns a `find` bound to the current admin request that runs the Content Manager's own
 * `collection-types.find` controller, so role permissions, field-level sanitization, draft/publish
 * status and locale handling are those of the Content Manager list view.
 *
 * The query object is handed over as an own `query` property on the request instead of through
 * Koa's `query` setter. The setter serializes the object to a query string that Strapi parses
 * again with `qs` (`arrayLimit: 100`), which silently turns an `$in`/`$notIn` list of more than
 * 100 ids into an object. The request's `params` and `query` are restored afterwards.
 */
export const createContentManagerFind =
  (strapi: Core.Strapi, ctx: any): ContentManagerFind =>
  async (uid, query) => {
    const controller = strapi.plugin('content-manager').controller('collection-types') as any;
    const request = ctx.request;
    const previousParams = ctx.params;
    const ownQuery = Object.getOwnPropertyDescriptor(request, 'query');

    ctx.params = { ...ctx.params, model: uid };
    Object.defineProperty(request, 'query', {
      value: { ...query },
      writable: true,
      configurable: true,
      enumerable: true,
    });

    try {
      await controller.find(ctx);
      if (ctx.status === 403) {
        throw new ForbiddenError('You are not allowed to read this content type');
      }
      // The caller always assigns the final response body afterwards, so ctx.body is not reset
      // here (assigning `undefined` would make Koa send an explicit 204).
      const body = ctx.body as ContentManagerPage | undefined;
      return body && Array.isArray(body.results) ? body : { results: [] };
    } finally {
      ctx.params = previousParams;
      if (ownQuery) {
        Object.defineProperty(request, 'query', ownQuery);
      } else {
        delete request.query;
      }
    }
  };
