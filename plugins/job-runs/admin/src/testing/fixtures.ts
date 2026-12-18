/** Sample API data for the admin component tests. Test code only (not in the build). */
import type { Instance, Job, LogLine, RunDetail, RunSummary } from '../api/types';

export const instance: Instance = {
  host: 'reports-worker-eu-west-07.example.internal',
  cronEnabled: true,
  runStore: { provider: 'strapi-db', scope: 'shared' },
  logStore: { provider: 'strapi-db', scope: 'shared' },
  lock: { provider: 'postgres-advisory' },
  unprotectedSingletons: false,
};

export const run = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  runId: '01M8SBSSTWZQHXETP3K69TX7GH',
  jobName: 'nightly-report',
  status: 'succeeded',
  trigger: 'schedule',
  triggeredBy: null,
  triggeredByName: null,
  instance: 'strapi-a',
  startedAt: new Date(Date.now() - 9 * 60_000).toISOString(),
  finishedAt: new Date().toISOString(),
  heartbeatAt: new Date().toISOString(),
  timedOutAt: null,
  durationMs: 2,
  summary: null,
  error: null,
  abandoned: false,
  overdueAfterTimeout: false,
  ...overrides,
});

export const runDetail = (overrides: Partial<RunDetail> = {}): RunDetail => ({
  ...run(),
  data: null,
  logCount: 0,
  ...overrides,
});

export const job = (name: string, extra: Partial<Job> = {}): Job => ({
  name,
  description: null,
  schedule: null,
  singleton: false,
  overlap: 'skip',
  timeoutMs: null,
  retention: null,
  internal: false,
  ...extra,
});

export const line = (seq: number, extra: Partial<LogLine> = {}): LogLine => ({
  runId: '01M8SBSSTWZQHXETP3K69TX7GH',
  seq,
  timestamp: '2026-12-01T17:52:50.529Z',
  level: 'info',
  message: `line ${seq}`,
  context: null,
  source: 'job',
  ...extra,
});
