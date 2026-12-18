import { join } from 'node:path';

import type { Core } from '@strapi/strapi';
import { describeNotifierContract } from '@thinklogicinc/job-runs-provider-kit/conformance';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import config from '../config';
import { logNotifier } from '../providers/log-notifier';
import createNotifiers, { withoutOptionValues } from './notifiers';

const fixtures = join(__dirname, '..', 'providers', '__fixtures__');

const fakeStrapi = (notifications: Record<string, unknown>) => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const settings: Record<string, unknown> = { ...config.default, notifications };
  const strapi = {
    log,
    dirs: { app: { root: fixtures } },
    plugin: () => ({ config: (key: string) => settings[key] }),
  } as unknown as Core.Strapi;
  return { strapi, log };
};

describe('the built-in log notifier passes the notifier contract', () => {
  describeNotifierContract(
    { describe, it, beforeEach, afterEach },
    async () => {
      const { strapi } = fakeStrapi({});
      const notifier = await logNotifier.init(
        {},
        {
          strapi,
          log: strapi.log as never,
          notifierName: 'dev-log',
        }
      );
      return { notifier };
    },
    { module: logNotifier as never, invalidOptions: [{ level: 'debug' }, 'loud'] }
  );

  it('logs failures as warnings, with the title, rule and run', async () => {
    const { strapi, log } = fakeStrapi({});
    const notifier = await logNotifier.init(
      {},
      { strapi, log: strapi.log as never, notifierName: 'dev-log' }
    );
    const { testNotification } = await import('@thinklogicinc/job-runs-provider-kit/conformance');
    const notification = testNotification();
    await notifier.send(notification, { signal: new AbortController().signal, attempt: 1 });
    expect(log.warn).toHaveBeenCalledWith(
      `[job-runs] notification dev-log: Job nightly-report failed (rule conformance-rule, ${notification.id})`,
      expect.objectContaining({ event: 'job-runs.run.failed', runId: '01RUNTEST00000000000000001' })
    );
  });
});

describe('notifiers service (spec §19.3, §19.5)', () => {
  const pkg = join(fixtures, 'good-notifier.cjs');

  it('loads nothing while notifications are off', async () => {
    const { strapi } = fakeStrapi({ enabled: false, notifiers: { a: { provider: pkg } } });
    const service = createNotifiers({ strapi });
    service.prepare();
    await service.init();
    expect(service.list()).toEqual([]);
  });

  it('checks options at prepare, starts notifiers at init with their settings, and closes them', async () => {
    const { strapi, log } = fakeStrapi({
      enabled: true,
      notifiers: {
        'dev-log': { provider: 'log' },
        'ops-chat': {
          provider: pkg,
          providerOptions: { token: 'tok-1234' },
          maxConcurrency: 1,
          sendTimeoutMs: 500,
        },
      },
      rules: [],
    });
    const service = createNotifiers({ strapi });
    service.prepare();
    expect(log.info).toHaveBeenCalledWith(
      '[job-runs] notifications are enabled but no rule is configured, so nothing will be sent'
    );
    await service.init();
    expect(service.list().map((n) => [n.name, n.maxConcurrency, n.sendTimeoutMs])).toEqual([
      ['dev-log', 2, 10_000],
      ['ops-chat', 1, 500],
    ]);
    const chat = service.get('ops-chat')?.notifier as unknown as {
      options: unknown;
      name: string;
      destroyed?: boolean;
    };
    expect(chat.options).toEqual({ token: 'tok-1234', validated: true });
    expect(chat.name).toBe('ops-chat');
    await service.destroy();
    expect(chat.destroyed).toBe(true);
  });

  it('stops startup when a provider rejects its options, without repeating them', () => {
    const { strapi } = fakeStrapi({
      enabled: true,
      notifiers: { 'ops-chat': { provider: pkg, providerOptions: { token: 'reject-me-please' } } },
    });
    const error = (() => {
      try {
        createNotifiers({ strapi }).prepare();
      } catch (e) {
        return e as Error;
      }
      throw new Error('expected prepare() to throw');
    })();
    expect(error.message).toContain('config.notifications.notifiers.ops-chat');
    expect(error.message).toContain('token [REDACTED] is revoked');
    expect(error.message).not.toContain('reject-me-please');
  });

  it('stops startup when a provider package is missing or not a notifier', () => {
    const missing = fakeStrapi({
      enabled: true,
      notifiers: { a: { provider: '@acme/not-installed' } },
    });
    expect(() => createNotifiers({ strapi: missing.strapi }).prepare()).toThrow(
      'can\'t load the notifier provider for "a" "@acme/not-installed"'
    );
    const notNotifier = fakeStrapi({
      enabled: true,
      notifiers: { a: { provider: join(fixtures, 'no-init.cjs') } },
    });
    expect(() => createNotifiers({ strapi: notNotifier.strapi }).prepare()).toThrow(
      "doesn't export init()"
    );
  });

  it('hides option values in any message', () => {
    expect(
      withoutOptionValues('bad token xoxb-1 for https://h/x', {
        token: 'xoxb-1',
        url: 'https://h/x',
        n: 3,
      })
    ).toBe('bad token [REDACTED] for [REDACTED]');
  });
});
