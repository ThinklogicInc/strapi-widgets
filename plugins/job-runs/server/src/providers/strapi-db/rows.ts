import type { LogEntry, Run } from '@thinklogicinc/job-runs-provider-kit';

/** Reads a datetime column, whatever form the database driver returns it in. */
export const toDate = (value: unknown): Date | null => {
  if (value === null || value === undefined) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Reads a JSON column; some drivers return it as text. */
export const toJson = <T>(value: unknown): T | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
};

const toNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

type Row = Record<string, unknown>;

export const rowToRun = (row: Row): Run => ({
  runId: String(row.runId),
  jobName: String(row.jobName),
  status: row.status as Run['status'],
  trigger: row.trigger as Run['trigger'],
  triggeredBy: toNumber(row.triggeredBy),
  instance: String(row.instance ?? ''),
  startedAt: toDate(row.startedAt) as Date,
  finishedAt: toDate(row.finishedAt),
  heartbeatAt: toDate(row.heartbeatAt) as Date,
  timedOutAt: toDate(row.timedOutAt),
  durationMs: toNumber(row.durationMs),
  summary: (row.summary as string | null | undefined) ?? null,
  data: toJson<Run['data']>(row.data),
  error: toJson<Run['error']>(row.error),
});

export const rowToLogEntry = (row: Row): LogEntry => ({
  runId: String(row.runId),
  seq: Number(row.seq),
  timestamp: toDate(row.timestamp) as Date,
  level: row.level as LogEntry['level'],
  message: String(row.message ?? ''),
  context: toJson<LogEntry['context']>(row.context),
  source: row.source as LogEntry['source'],
});

/** Opaque page cursors: base64url JSON, so callers can't depend on their shape. */
export const encodeCursor = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * Reads a cursor and checks its shape, so a tampered cursor is rejected instead of reaching a
 * query with unexpected types.
 */
export const decodeCursor = <T>(
  cursor: string | undefined,
  isValid: (value: unknown) => value is T
): T | null => {
  if (!cursor) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    value = undefined;
  }
  if (!isValid(value)) {
    // The contract's InvalidCursorError (job-runs v0.6.0): the admin API answers 400.
    throw Object.assign(new Error('job-runs: invalid page cursor'), { code: 'invalid-cursor' });
  }
  return value;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const isRunCursor = (value: unknown): value is { t: number; id: string } =>
  isRecord(value) && Number.isFinite(value.t) && typeof value.id === 'string';

export const isLogCursor = (value: unknown): value is { seq: number } =>
  isRecord(value) && Number.isInteger(value.seq);

/** Splits a list for `$in` queries, so no statement exceeds a driver's parameter limit. */
export const chunks = <T>(items: T[], size = 500): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
};
