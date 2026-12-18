import type { Core } from '@strapi/strapi';

import { StoreUnavailable } from '../api/context';
import { InputError } from '../api/validate';
import { errorText } from '../runtime/best-effort';

type Ctx = {
  params: Record<string, string>;
  query: Record<string, unknown>;
  /** Set by Strapi's admin authentication: the signed-in admin. */
  state: { user?: { id?: number } };
  status: number;
  body: unknown;
  badRequest(message: string, details?: unknown): void;
  notFound(message: string): void;
};

/**
 * Wraps a controller action: bad input → `400` (`{ field }` in details), an invalid cursor →
 * `400`, a store that doesn't answer → `503`, both with Strapi's standard error shape and no
 * internals. Anything else is left to Strapi (`500`, logged).
 */
export const handle =
  (strapi: Core.Strapi, action: (ctx: Ctx) => Promise<void>) => async (ctx: Ctx) => {
    try {
      await action(ctx);
    } catch (error) {
      if (error instanceof InputError) {
        ctx.badRequest(error.message, { field: error.field });
        return;
      }
      if ((error as { code?: unknown })?.code === 'invalid-cursor') {
        ctx.badRequest('cursor must be a cursor from a previous page', { field: 'cursor' });
        return;
      }
      if (error instanceof StoreUnavailable) {
        strapi.log.warn(`[job-runs] admin API: ${error.message}: ${errorText(error.reason)}`);
        ctx.status = 503;
        ctx.body = {
          data: null,
          error: {
            status: 503,
            name: 'ServiceUnavailableError',
            message: error.message,
            details: {},
          },
        };
        return;
      }
      throw error;
    }
  };

export type { Ctx };
