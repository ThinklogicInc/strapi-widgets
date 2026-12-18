import { describe, expect, it } from 'vitest';

import * as validate from './validate';

const rejects = (fn: () => unknown, field: string) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(validate.InputError);
    expect((error as validate.InputError).field).toBe(field);
    return;
  }
  throw new Error('expected an InputError');
};

describe('admin API input checks (spec §11)', () => {
  it('job names: adopters’ kebab-case and the plugin’s own job-runs: jobs', () => {
    expect(validate.jobName('nightly-report')).toBe('nightly-report');
    expect(validate.jobName('job-runs:maintenance')).toBe('job-runs:maintenance');
    for (const bad of ['Nightly', 'a b', '../x', 'x'.repeat(101), 'job-runs:', 42, undefined]) {
      rejects(() => validate.jobName(bad), 'name');
    }
  });

  it('run IDs are ULIDs', () => {
    expect(validate.runId('01M8SBSSTWZQHXETP3K69TX7GH')).toBe('01M8SBSSTWZQHXETP3K69TX7GH');
    for (const bad of [
      '01M8SBSSTWZQHXETP3K69TX7G',
      '01m8sbsstwzqhxetp3k69tx7gh',
      '01M8SBSSTWZQHXETP3K69TX7GI',
      1,
    ]) {
      rejects(() => validate.runId(bad), 'runId');
    }
  });

  it('status is one value; level and source may repeat or be comma-separated', () => {
    expect(validate.status(undefined)).toBeUndefined();
    expect(validate.status('failed')).toBe('failed');
    rejects(() => validate.status('abandoned'), 'status');
    rejects(() => validate.status(['failed', 'running']), 'status');
    expect(validate.levels(['warn', 'error'])).toEqual(['warn', 'error']);
    expect(validate.levels('warn,error,warn')).toEqual(['warn', 'error']);
    rejects(() => validate.levels('trace'), 'level');
    expect(validate.sources('host-logger')).toEqual(['host-logger']);
    rejects(() => validate.sources(['job', 'console']), 'source');
  });

  it('limit is 1–100, default 25', () => {
    expect(validate.limit(undefined)).toBe(25);
    expect(validate.limit('100')).toBe(100);
    for (const bad of ['0', '101', '1.5', '-1', 'ten', '1000', ['5', '6']])
      rejects(() => validate.limit(bad), 'limit');
  });

  it('cursors are opaque base64url strings of at most 512 characters', () => {
    expect(validate.cursor(undefined)).toBeUndefined();
    expect(validate.cursor('')).toBeUndefined();
    expect(validate.cursor('eyJ0IjoxfQ')).toBe('eyJ0IjoxfQ');
    for (const bad of ['a b', 'x'.repeat(513), '<script>', ['a', 'b']])
      rejects(() => validate.cursor(bad), 'cursor');
  });

  it('rejects query parameters a route does not take', () => {
    expect(() => validate.onlyQuery({ status: 'failed' }, ['status'])).not.toThrow();
    rejects(() => validate.onlyQuery({ sort: 'asc' }, ['status']), 'sort');
  });
});
