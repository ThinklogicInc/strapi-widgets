/**
 * Admin API input checks (spec §11), hand-written and typed (spike S10). A failed check throws an
 * `InputError` naming the field; the controller turns it into Strapi's standard `400`. Messages
 * never echo the rejected value beyond a short, safe description.
 */
import type { LogLevel, LogSource, RunStatus } from '@thinklogicinc/job-runs-provider-kit';

import { JOB_NAME_PATTERN, MAX_JOB_NAME } from '../services/registry';

export class InputError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = 'InputError';
    this.field = field;
  }
}

export const RUN_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
export const STATUSES: RunStatus[] = ['running', 'succeeded', 'failed', 'skipped', 'interrupted'];
export const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
export const SOURCES: LogSource[] = ['job', 'strapi', 'host-logger'];
export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;
const MAX_CURSOR = 512;
const CURSOR = /^[A-Za-z0-9_-]+$/;
const INTERNAL_NAME = /^job-runs:[a-z0-9]+(-[a-z0-9]+)*$/;

/** A job name in the path: the adopters' pattern, or one of the plugin's own `job-runs:` jobs. */
export const jobName = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    value.length > MAX_JOB_NAME ||
    !(JOB_NAME_PATTERN.test(value) || INTERNAL_NAME.test(value))
  ) {
    throw new InputError('name', 'name must be a job name (lowercase kebab-case)');
  }
  return value;
};

export const runId = (value: unknown): string => {
  if (typeof value !== 'string' || !RUN_ID.test(value)) {
    throw new InputError('runId', 'runId must be a run ID (26 characters, a ULID)');
  }
  return value;
};

/** Optional; one value. */
export const status = (value: unknown): RunStatus | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !STATUSES.includes(value as RunStatus)) {
    throw new InputError('status', `status must be one of ${STATUSES.join(', ')}`);
  }
  return value as RunStatus;
};

/** Optional and repeatable (`?level=warn&level=error`), or comma-separated. */
const list = <T extends string>(
  field: string,
  value: unknown,
  allowed: readonly T[]
): T[] | undefined => {
  if (value === undefined) return undefined;
  const raw = (Array.isArray(value) ? value : [value]).flatMap((item) =>
    typeof item === 'string' ? item.split(',') : [item]
  );
  if (
    raw.length === 0 ||
    raw.length > allowed.length * 2 ||
    !raw.every((item) => allowed.includes(item as T))
  ) {
    throw new InputError(field, `${field} must be one or more of ${allowed.join(', ')}`);
  }
  return [...new Set(raw as T[])];
};

export const levels = (value: unknown) => list('level', value, LEVELS);
export const sources = (value: unknown) => list('source', value, SOURCES);

export const limit = (value: unknown): number => {
  if (value === undefined) return DEFAULT_LIMIT;
  const parsed = typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
    throw new InputError('limit', `limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  return parsed;
};

/** Opaque: only its shape is checked here; the store decides what it means. */
export const cursor = (value: unknown): string | undefined => {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > MAX_CURSOR || !CURSOR.test(value)) {
    throw new InputError('cursor', 'cursor must be a cursor from a previous page');
  }
  return value;
};

/** Rejects query parameters a route doesn't take. */
export const onlyQuery = (query: Record<string, unknown>, allowed: string[]) => {
  const extra = Object.keys(query).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    throw new InputError(
      extra[0] as string,
      `unknown query parameter (allowed: ${allowed.join(', ') || 'none'})`
    );
  }
};
