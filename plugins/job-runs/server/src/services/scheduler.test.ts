import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import type { JobDefinition, JobRunner } from '../jobs/types';
import createRegistry from './registry';
import createScheduler, { taskName } from './scheduler';

type Task = { task: () => Promise<void>; options: { rule: string } };

/**
 * Behaves like Strapi 5.60's cron service where it matters (spike S8): an invalid rule is logged
 * and dropped, never thrown; `jobs` lists what was added; `remove` drops tasks by name.
 */
const fakeCron = () => {
  let jobs: Array<{ name: string; task: Task }> = [];
  return {
    add(tasks: Record<string, Task>) {
      for (const [name, task] of Object.entries(tasks)) {
        if (/^(\S+\s+){4,6}\S+$/.test(task.options.rule)) jobs.push({ name, task });
      }
      return this;
    },
    remove(name: string) {
      jobs = jobs.filter((job) => job.name !== name);
      return this;
    },
    get jobs() {
      return jobs;
    },
    fire(name: string) {
      return jobs.find((job) => job.name === name)?.task.task();
    },
  };
};

const setup = ({ cronEnabled }: { cronEnabled?: boolean } = {}) => {
  const cron = fakeCron();
  const start = vi.fn(
    async (): ReturnType<JobRunner['start']> => ({ ran: false, reason: 'running' })
  );
  const services: Record<string, unknown> = { runner: { start } };
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const strapi = {
    cron,
    log,
    config: {
      get: (key: string, fallback: unknown) =>
        key === 'server.cron.enabled' ? (cronEnabled ?? fallback) : undefined,
    },
    plugin: () => ({ service: (name: string) => services[name] }),
  } as unknown as Core.Strapi;
  services.scheduler = createScheduler({ strapi });
  services.registry = createRegistry({ strapi });
  const registry = services.registry as ReturnType<typeof createRegistry>;
  const scheduler = services.scheduler as ReturnType<typeof createScheduler>;
  const names = () => cron.jobs.map((job) => job.name);
  return { cron, registry, scheduler, start, log, names };
};

const job = (name: string, schedule?: string): JobDefinition => ({
  name,
  ...(schedule ? { schedule } : {}),
  run: async () => {},
});

describe('Strapi cron integration (spec §9, spike S8)', () => {
  it('rejects an invalid schedule at registration, and keeps nothing', () => {
    const { registry, names } = setup({ cronEnabled: true });
    expect(() => registry.register(job('bad-job', 'every day'))).toThrow(
      'job "bad-job" has an invalid schedule "every day"'
    );
    expect(registry.get('bad-job')).toBeUndefined();
    expect(names()).toEqual([]);
  });

  it('checks schedules before bootstrap, but only schedules them in bootstrap', () => {
    const { registry, scheduler, names } = setup({ cronEnabled: true });
    registry.register(job('nightly', '0 0 2 * * *'));
    registry.register(job('on-demand'));
    expect(names()).toEqual([]);

    scheduler.start(registry.list());
    expect(names()).toEqual(['job-runs:nightly']);
    expect(scheduler.isActive()).toBe(true);
  });

  it('schedules a job registered after bootstrap straight away', () => {
    const { registry, scheduler, names } = setup({ cronEnabled: true });
    scheduler.start([]);
    registry.register(job('late', '*/5 * * * *'));
    expect(names()).toEqual(['job-runs:late']);
  });

  it('schedules nothing while cron is disabled, and still checks schedules', () => {
    const { registry, scheduler, names, log } = setup({ cronEnabled: false });
    registry.register(job('nightly', '0 0 2 * * *'));
    scheduler.start(registry.list());
    registry.register(job('late', '0 0 3 * * *'));
    expect(names()).toEqual([]);
    expect(scheduler.isActive()).toBe(false);
    expect(() => registry.register(job('broken', 'nope'))).toThrow('invalid schedule');
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('cron is disabled'));
    // The jobs stay registered: they can still be started from code.
    expect(registry.list().map((j) => j.name)).toEqual(['nightly', 'late']);
  });

  it('treats a missing cron flag as enabled, like Strapi', () => {
    const { registry, scheduler, names } = setup();
    registry.register(job('nightly', '0 0 2 * * *'));
    scheduler.start(registry.list());
    expect(names()).toEqual(['job-runs:nightly']);
  });

  it('starts a run with trigger "schedule" and waits for it', async () => {
    const { registry, scheduler, start, cron } = setup({ cronEnabled: true });
    let finished = false;
    start.mockResolvedValueOnce({
      ran: true,
      runId: 'x',
      done: new Promise((resolve) =>
        setTimeout(() => {
          finished = true;
          resolve({ runId: 'x', status: 'succeeded' });
        }, 5)
      ),
    });
    scheduler.start([]);
    registry.register(job('nightly', '0 0 2 * * *'));

    await cron.fire(taskName('nightly'));
    expect(start).toHaveBeenCalledWith('nightly', { trigger: 'schedule' });
    expect(finished).toBe(true);
  });

  it("logs a start that throws instead of handing it to Strapi's cron", async () => {
    const { registry, scheduler, start, cron, log } = setup({ cronEnabled: true });
    start.mockRejectedValueOnce(new Error('stores not ready'));
    scheduler.start([]);
    registry.register(job('nightly', '0 0 2 * * *'));
    await expect(cron.fire(taskName('nightly'))).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('stores not ready'));
  });

  it('removes only its own tasks on stop', () => {
    const { registry, scheduler, names, cron } = setup({ cronEnabled: true });
    cron.add({ 'host-task': { task: async () => {}, options: { rule: '* * * * *' } } });
    scheduler.start([]);
    registry.register(job('a', '* * * * *'));
    registry.register(job('b', '* * * * *'));
    scheduler.stop();
    expect(names()).toEqual(['host-task']);
    expect(scheduler.isActive()).toBe(false);
  });
});
