import { describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  isUniqueViolation,
  NotFoundError,
  ValidationError,
  withErrorHandling,
} from './errors';

// OWASP A10 (security.md): plugin errors become short 4xx responses, a race that reaches a unique
// index becomes a 409, and anything else is left to Strapi's own error handling.
const handle = async (error: unknown) => {
  const ctx: { status?: number; body?: any } = {};
  const { action } = withErrorHandling({
    action: async (_ctx: unknown) => {
      throw error;
    },
  });
  await action(ctx);
  return ctx;
};

describe('withErrorHandling', () => {
  it('passes a successful handler result through', async () => {
    const { action } = withErrorHandling({ action: async (ctx: any) => (ctx.body = { ok: 1 }) });
    const ctx: any = {};
    await expect(action(ctx)).resolves.toEqual({ ok: 1 });
  });

  it.each([
    [new ValidationError('Folder name is required', { field: 'name' }), 400, 'ValidationError'],
    [new ForbiddenError(), 403, 'ForbiddenError'],
    [new NotFoundError(), 404, 'NotFoundError'],
    [new ConflictError('Changed meanwhile'), 409, 'ConflictError'],
  ])('maps %s to its status with a short body', async (error, status, name) => {
    const ctx = await handle(error);
    expect(ctx.status).toBe(status);
    expect(ctx.body).toEqual({
      data: null,
      error: {
        status,
        name,
        message: (error as Error).message,
        details: (error as ValidationError).details,
      },
    });
  });

  it.each([
    ['PostgreSQL', { code: '23505' }],
    ['MySQL', { code: 'ER_DUP_ENTRY' }],
    ['SQLite', { code: 'SQLITE_CONSTRAINT_UNIQUE' }],
    ['a wrapped cause', { cause: { code: '23505' } }],
    ['an original error', { original: { code: 'ER_DUP_ENTRY' } }],
    ['only a message', new Error('UNIQUE constraint failed: content_tree_folders.path')],
  ])('turns a unique index violation (%s) into a 409', async (_label, error) => {
    const ctx = await handle(error);
    expect(ctx.status).toBe(409);
    expect(ctx.body.error.name).toBe('ConflictError');
    expect(ctx.body.error.message).toMatch(/changed by someone else/);
  });

  it('rethrows anything else, so Strapi answers it (and nothing internal leaks here)', async () => {
    const boom = new Error('connection refused');
    await expect(handle(boom)).rejects.toBe(boom);
  });
});

describe('isUniqueViolation', () => {
  it('ignores other database errors', () => {
    for (const error of [
      { code: '23503' }, // foreign key
      { code: 'ER_LOCK_DEADLOCK' },
      new Error('syntax error at or near'),
      null,
      undefined,
      'unique',
    ]) {
      expect(isUniqueViolation(error)).toBe(false);
    }
  });
});
