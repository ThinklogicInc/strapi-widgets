import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import type { JobDefinition } from '../jobs/types';
import makeRegistry from './registry';

/**
 * Schedules are covered in scheduler.test.ts and lock checks in lock.test.ts; here the scheduler
 * accepts everything, and the lock service is ready only when a test says so.
 */
const createRegistry = (lock = { ready: () => false, checkJobs: vi.fn(async () => {}) }) =>
  makeRegistry({
    strapi: {
      plugin: () => ({
        service: (name: string) => (name === 'lock' ? lock : { register: () => {} }),
      }),
    } as unknown as Core.Strapi,
  });

const job = (overrides: Record<string, unknown> = {}) =>
  ({ name: 'nightly-report', run: async () => {}, ...overrides }) as unknown as JobDefinition;

describe('job registry (spec §5)', () => {
  it('registers, finds and lists jobs', () => {
    const registry = createRegistry();
    registry.register(
      job({
        description: 'Builds the report',
        schedule: '0 0 2 * * *',
        overlap: 'allow',
        timeoutMs: 60_000,
        captureStack: true,
      })
    );
    registry.register(job({ name: 'a1-b2' }));
    expect(registry.get('nightly-report')?.timeoutMs).toBe(60_000);
    expect(registry.get('missing')).toBeUndefined();
    expect(registry.list().map((j) => j.name)).toEqual(['nightly-report', 'a1-b2']);
  });

  it('keeps a frozen copy, so later changes to the object have no effect', () => {
    const registry = createRegistry();
    const def = job();
    registry.register(def);
    def.timeoutMs = 5;
    expect(registry.get('nightly-report')?.timeoutMs).toBeUndefined();
    expect(Object.isFrozen(registry.get('nightly-report'))).toBe(true);
  });

  it('rejects a duplicate name', () => {
    const registry = createRegistry();
    registry.register(job());
    expect(() => registry.register(job())).toThrow('job "nightly-report" is already registered');
  });

  it.each([
    ['', 'needs a name'],
    ['Nightly', 'invalid name'],
    ['nightly_report', 'invalid name'],
    ['-nightly', 'invalid name'],
    ['nightly-', 'invalid name'],
    ['nightly--report', 'invalid name'],
    ['nightly report', 'invalid name'],
    ['a'.repeat(101), 'longer than 100 characters'],
    ['job-runs:maintenance', 'reserved prefix "job-runs:"'],
  ])('rejects the name %j', (name, message) => {
    expect(() => createRegistry().register(job({ name }))).toThrow(message);
  });

  it('accepts a 100-character name', () => {
    expect(() => createRegistry().register(job({ name: 'a'.repeat(100) }))).not.toThrow();
  });

  it.each([
    [{ run: 'not a function' }, 'needs a run(ctx) function'],
    [{ description: 42 }, 'description'],
    [{ schedule: '' }, 'schedule'],
    [{ schedule: 5 }, 'schedule'],
    [{ overlap: 'queue' }, 'overlap'],
    [{ timeoutMs: 0 }, 'timeoutMs'],
    [{ timeoutMs: 1.5 }, 'timeoutMs'],
    [{ timeoutMs: 2 ** 31 }, 'timeoutMs'],
    [{ captureStack: 'yes' }, 'captureStack'],
    [{ retries: 3 }, 'unknown option "retries"'],
    [{ singleton: 'yes' }, "singleton that isn't true or false"],
    [{ retention: { days: 0 } }, 'has an invalid retention: retention.days must be an integer'],
    [{ retention: 'forever' }, 'has an invalid retention: retention must be an object'],
    [{ name: 'job-runs:sneaky' }, 'uses the reserved prefix'],
  ])('rejects %j', (overrides, message) => {
    expect(() => createRegistry().register(job(overrides))).toThrow(message);
  });

  it('accepts singleton (v0.3.0) and checks singleton jobs registered after bootstrap', () => {
    const lock = { ready: () => true, checkJobs: vi.fn(async () => {}) };
    const registry = createRegistry(lock);
    registry.register(job({ name: 'plain' }));
    registry.register(job({ name: 'single', singleton: true }));
    expect(registry.get('single')?.singleton).toBe(true);
    // Only the singleton job is checked, with every job registered so far.
    expect(lock.checkJobs).toHaveBeenCalledTimes(1);
    expect(lock.checkJobs).toHaveBeenCalledWith(
      [expect.objectContaining({ name: 'plain' }), expect.objectContaining({ name: 'single' })],
      expect.objectContaining({ name: 'single' })
    );
  });

  it('leaves singleton jobs registered before bootstrap to bootstrap', () => {
    const lock = { ready: () => false, checkJobs: vi.fn(async () => {}) };
    createRegistry(lock).register(job({ singleton: true }));
    expect(lock.checkJobs).not.toHaveBeenCalled();
  });

  it('accepts retention (v0.5.0), and reserves job-runs: names for the plugin', () => {
    const registry = createRegistry();
    registry.register(job({ retention: { days: 7, maxRuns: 20 } }));
    expect(registry.get('nightly-report')?.retention).toEqual({ days: 7, maxRuns: 20 });
    registry.registerInternal(job({ name: 'job-runs:maintenance' }));
    expect(registry.get('job-runs:maintenance')).toBeDefined();
    expect(() => registry.registerInternal(job({ name: 'tidy-up' }))).toThrow(
      'must start with "job-runs:"'
    );
    expect(() => registry.registerInternal(job({ name: 'job-runs:Bad' }))).toThrow('invalid name');
  });

  it('rejects something that is not a job definition', () => {
    expect(() => createRegistry().register(null as unknown as JobDefinition)).toThrow(
      'needs a job definition object'
    );
  });
});
