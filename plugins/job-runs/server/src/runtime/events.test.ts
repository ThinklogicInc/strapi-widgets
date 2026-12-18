import { describe, expect, it } from 'vitest';

import type { JobRunEventData } from '../jobs/types';
import { countConsecutiveFailures, createEvent, eventSource } from './events';

const data: JobRunEventData = {
  runId: '01JDQ5Z3G7Y0000000000000AA',
  jobName: 'nightly-report',
  status: 'failed',
  trigger: 'schedule',
  instance: 'host-1',
  startedAt: '2026-11-25T02:00:00.000Z',
  finishedAt: '2026-11-25T02:00:01.000Z',
  durationMs: 1000,
  summary: null,
  error: { name: 'Error', message: 'boom' },
  consecutiveFailures: 1,
  adminUrl: null,
};

describe('run events (spec §19.2)', () => {
  it('have the CloudEvents 1.0 shape', () => {
    const time = new Date('2026-11-25T02:00:01.500Z');
    expect(
      createEvent('job-runs.run.failed', data, { id: 'E1', source: 'strapi://app/job-runs', time })
    ).toEqual({
      specversion: '1.0',
      id: 'E1',
      source: 'strapi://app/job-runs',
      type: 'job-runs.run.failed',
      subject: 'nightly-report',
      time: '2026-11-25T02:00:01.500Z',
      datacontenttype: 'application/json',
      jobrunsdataversion: '1',
      data,
    });
  });

  it('name the app in source, encoded as one segment', () => {
    expect(eventSource('my-cms')).toBe('strapi://my-cms/job-runs');
    expect(eventSource('@acme/cms')).toBe('strapi://%40acme%2Fcms/job-runs');
    expect(eventSource(undefined)).toBe('strapi://strapi/job-runs');
  });
});

describe('consecutiveFailures', () => {
  const runs = (...statuses: string[]) => statuses.map((status, i) => ({ runId: `r${i}`, status }));

  it('counts this run and the failures before it, up to the last success', () => {
    expect(
      countConsecutiveFailures(runs('failed', 'failed', 'failed', 'succeeded', 'failed'), 'r0')
    ).toBe(3);
    expect(countConsecutiveFailures(runs('failed', 'succeeded'), 'r0')).toBe(1);
  });

  it('ignores runs newer than this one', () => {
    expect(countConsecutiveFailures(runs('failed', 'failed', 'succeeded'), 'r1')).toBe(1);
  });

  it('neither counts nor stops at running, skipped or interrupted runs', () => {
    expect(
      countConsecutiveFailures(runs('failed', 'running', 'skipped', 'interrupted', 'failed'), 'r0')
    ).toBe(2);
  });

  it("counts this run once even if its record wasn't saved", () => {
    expect(countConsecutiveFailures(runs('failed', 'succeeded'), 'missing')).toBe(2);
    expect(countConsecutiveFailures([], 'missing')).toBe(1);
  });

  it('stops at 100', () => {
    expect(countConsecutiveFailures(runs(...Array(150).fill('failed')), 'r0')).toBe(100);
  });
});
