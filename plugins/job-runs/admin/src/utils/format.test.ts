import { describe, expect, it } from 'vitest';

import {
  absoluteTime,
  bytes,
  cut,
  duration,
  logTime,
  relativeTime,
  scheduleInWords,
  shortRunId,
} from './format';

describe('admin formatting (v0.4.1 Q1, Q2, Q7)', () => {
  it('shows absolute times in the given timezone, with the UTC offset', () => {
    expect(absoluteTime('2026-12-01T17:52:50.000Z', 'America/Chicago')).toBe(
      '2026-12-01 11:52:50 (UTC−6)'
    );
    expect(absoluteTime('2026-12-01T17:52:50.000Z', 'UTC')).toBe('2026-12-01 17:52:50 (UTC)');
    expect(absoluteTime('2026-12-01T17:52:50.000Z', 'Asia/Kolkata')).toBe(
      '2026-12-01 23:22:50 (UTC+5:30)'
    );
  });

  it('shows relative times in the locale’s words', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(relativeTime('2026-12-01T11:55:00Z', 'en', now)).toBe('5 minutes ago');
    expect(relativeTime('2026-12-01T11:59:58Z', 'en', now)).toBe('now');
    expect(relativeTime('2026-11-30T12:00:00Z', 'en', now)).toBe('yesterday');
    expect(relativeTime('2026-12-01T09:00:00Z', 'en', now)).toBe('3 hours ago');
  });

  it('formats durations compactly', () => {
    expect([850, 12_400, 3_000, 83_000, 3_720_000].map(duration)).toEqual([
      '850 ms',
      '12.4 s',
      '3 s',
      '1m 23s',
      '1h 02m',
    ]);
  });

  it('shows log times to the millisecond, in the given timezone', () => {
    expect(logTime('2026-12-01T17:52:50.529Z', 'America/Chicago')).toBe('11:52:50.529');
    expect(logTime('2026-12-01T17:52:50.005Z', 'UTC')).toBe('17:52:50.005');
  });

  it('shows sizes in bytes, KB and MB (1 KB = 1,024 bytes)', () => {
    expect([512, 4096, 5120, 20_011, 16_384, 1_300_000].map(bytes)).toEqual([
      '512 bytes',
      '4 KB',
      '5 KB',
      '19.5 KB',
      '16 KB',
      '1.2 MB',
    ]);
  });

  it('shortens run IDs and long names', () => {
    expect(shortRunId('01M8SBSSTWZQHXETP3K69TX7GH')).toBe('01M8SB…X7GH');
    expect(cut('reports-worker-eu-west-07.example.internal', 24)).toBe('reports-worker-eu-west-…');
    expect(cut('strapi-a', 24)).toBe('strapi-a');
  });

  it.each([
    ['0 */15 * * * *', 'Every 15 minutes'],
    ['*/5 * * * *', 'Every 5 minutes'],
    ['0 0 2 * * *', 'Daily at 02:00'],
    ['0 0 * * * *', 'Hourly'],
    ['0 0 */6 * * *', 'Every 6 hours'],
    ['0 6 * * 1', 'Mondays at 06:00'],
    ['0 30 7 * * 1-5', 'Weekdays at 07:30'],
    ['* * * * * *', 'Every second'],
    ['0 0 2 1 * *', null],
    ['0 */7 3 * * *', null],
    ['not a cron', null],
  ])('describes %s as %s', (expression, words) => {
    expect(scheduleInWords(expression)).toBe(words);
  });
});
