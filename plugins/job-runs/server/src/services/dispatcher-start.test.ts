import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import config from '../config';
import createDispatcher from './dispatcher';

const setup = (notifications: Record<string, unknown>, jobs: string[] = []) => {
  const values: Record<string, unknown> = { ...config.default, notifications };
  const onEnqueued = vi.fn();
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const services: Record<string, unknown> = {
    outbox: { onEnqueued },
    notifiers: { list: () => [], get: () => undefined },
    registry: { list: () => jobs.map((name) => ({ name })) },
  };
  const strapi = {
    log,
    db: { query: () => ({ updateMany: async () => ({ count: 0 }) }) },
    plugin: () => ({ config: (key: string) => values[key], service: (n: string) => services[n] }),
  } as unknown as Core.Strapi;
  return { dispatcher: createDispatcher({ strapi }), onEnqueued, log };
};

const rules = [
  { name: 'r', events: ['job-runs.run.failed'], jobs: ['known', 'later'], notifiers: ['n'] },
];

describe('dispatcher start (spec §19.6)', () => {
  it('starts after a local enqueue and on a timer, when dispatch is on', async () => {
    const { dispatcher, onEnqueued, log } = setup(
      { enabled: true, notifiers: { n: { provider: 'log' } }, rules },
      ['known']
    );
    dispatcher.start();
    expect(onEnqueued).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith(
      `[job-runs] notification rule "r" names jobs that aren't registered (yet): later`
    );
    await dispatcher.stop();
  });

  it('never sends from an instance with dispatch false (it still enqueues)', async () => {
    const { dispatcher, onEnqueued, log } = setup({ enabled: true, dispatch: false, rules: [] });
    dispatcher.start();
    expect(onEnqueued).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      '[job-runs] notifications.dispatch is false: this instance never sends'
    );
    await dispatcher.stop();
  });

  it('does nothing while notifications are off', () => {
    const { dispatcher, onEnqueued } = setup({ enabled: false });
    dispatcher.start();
    expect(onEnqueued).not.toHaveBeenCalled();
  });
});
