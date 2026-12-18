import { describe, expect, it } from 'vitest';

import type { JobRunEvent } from '../jobs/types';
import { formatDuration, notificationText } from '../runtime/notification-text';
import { retryDelay } from './dispatcher';

const backoff = { initialMs: 5_000, maxMs: 3_600_000 };

describe('retry backoff (spec §19.4)', () => {
  it('doubles from initialMs, with 50–100 % jitter', () => {
    expect(retryDelay(1, backoff, undefined, () => 0)).toBe(2_500);
    expect(retryDelay(1, backoff, undefined, () => 1)).toBe(5_000);
    expect(retryDelay(3, backoff, undefined, () => 1)).toBe(20_000);
  });

  it('never goes past maxMs', () => {
    expect(retryDelay(30, backoff, undefined, () => 1)).toBe(3_600_000);
  });

  it('waits at least retryAfterMs when the notifier asks', () => {
    expect(retryDelay(1, backoff, 60_000, () => 1)).toBe(60_000);
    expect(retryDelay(1, backoff, -5, () => 1)).toBe(5_000);
    expect(retryDelay(1, backoff, 'soon', () => 1)).toBe(5_000);
  });
});

describe('notification text (spec §19.3)', () => {
  const event = (
    overrides: Partial<JobRunEvent['data']>,
    type: JobRunEvent['type'] = 'job-runs.run.failed'
  ) =>
    ({
      type,
      data: {
        runId: '01RUN',
        jobName: 'nightly-report',
        status: 'failed',
        trigger: 'schedule',
        instance: 'strapi-a',
        startedAt: '',
        finishedAt: '',
        durationMs: 83_200,
        summary: null,
        error: { name: 'FeedError', message: 'Feed returned 503' },
        consecutiveFailures: 3,
        adminUrl: null,
        ...overrides,
      },
    }) as JobRunEvent;

  it('gives every event type a title, and a few lines of body', () => {
    expect(notificationText(event({}))).toEqual({
      title: 'Job nightly-report failed',
      body: [
        'Status: failed',
        'Run: 01RUN (schedule, on strapi-a)',
        'Duration: 1m 23s',
        'Error: FeedError: Feed returned 503',
        'Failures in a row: 3',
      ].join('\n'),
      url: null,
    });
    expect(
      notificationText(event({ error: null, status: 'succeeded' }, 'job-runs.run.recovered')).title
    ).toBe('Job nightly-report recovered');
    expect(notificationText(event({}, 'job-runs.run.abandoned')).title).toBe(
      'Job nightly-report was abandoned'
    );
  });

  it('formats durations compactly', () => {
    expect([850, 12_400, 83_000, 3_720_000].map(formatDuration)).toEqual([
      '850 ms',
      '12.4 s',
      '1m 23s',
      '1h 02m',
    ]);
  });
});
