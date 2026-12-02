/**
 * Plugin-owned error types, mapped to HTTP responses by `withErrorHandling` in the controllers.
 * They deliberately do not extend `@strapi/utils` errors: Strapi's error middleware matches those
 * with `instanceof`, which fails whenever a second copy of `@strapi/utils` is resolved (for
 * example when the plugin is linked from a folder with its own node_modules).
 */
export class ContentTreeError extends Error {
  status: number;

  details: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    name: string,
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = name;
    this.status = status;
    this.details = details;
  }
}

export class ValidationError extends ContentTreeError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 400, 'ValidationError', details);
  }
}

export class NotFoundError extends ContentTreeError {
  constructor(message = 'Not found') {
    super(message, 404, 'NotFoundError');
  }
}

export class ForbiddenError extends ContentTreeError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'ForbiddenError');
  }
}

export class ConflictError extends ContentTreeError {
  constructor(message: string) {
    super(message, 409, 'ConflictError');
  }
}

const CONFLICT_MESSAGE =
  'The folder tree was changed by someone else at the same time. Reload and try again.';

/** Unique index violation on PostgreSQL, MySQL/MariaDB or SQLite. */
export const isUniqueViolation = (error: unknown): boolean => {
  const candidate = error as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
    cause?: any;
    original?: any;
  };
  const codes = [candidate?.code, candidate?.cause?.code, candidate?.original?.code].map(String);
  if (
    codes.some(
      (code) => code === '23505' || code === 'ER_DUP_ENTRY' || code === 'SQLITE_CONSTRAINT_UNIQUE'
    )
  ) {
    return true;
  }
  const message = String(candidate?.message ?? '');
  return /unique constraint|UNIQUE constraint failed|Duplicate entry/i.test(message);
};

type Handler = (ctx: any) => Promise<unknown> | unknown;

const respond = (ctx: any, error: ContentTreeError) => {
  ctx.status = error.status;
  ctx.body = {
    data: null,
    error: {
      status: error.status,
      name: error.name,
      message: error.message,
      details: error.details,
    },
  };
};

/**
 * Wraps controller handlers so plugin errors (and unique index races) become proper HTTP
 * responses; anything else propagates to Strapi's error middleware.
 */
export const withErrorHandling = <T extends Record<string, Handler>>(handlers: T): T => {
  const wrapped: Record<string, Handler> = {};
  for (const [name, handler] of Object.entries(handlers)) {
    wrapped[name] = async (ctx: any) => {
      try {
        return await handler(ctx);
      } catch (error) {
        if (error instanceof ContentTreeError) {
          respond(ctx, error);
          return undefined;
        }
        // Tree changes are serialized (utils/tree-change.ts), so this is a last line of defence: a
        // write that still reaches a unique index is reported as a conflict instead of a 500.
        if (isUniqueViolation(error)) {
          respond(ctx, new ConflictError(CONFLICT_MESSAGE));
          return undefined;
        }
        throw error;
      }
    };
  }
  return wrapped as T;
};
