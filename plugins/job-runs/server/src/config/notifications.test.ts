import { describe, expect, it } from 'vitest';

import { notificationsConfig, validateNotifications } from './notifications';

const notifiers = { 'dev-log': { provider: 'log' }, 'ops-slack': { provider: '@acme/slack' } };
const rule = {
  name: 'nightly-failures',
  events: ['job-runs.run.failed', 'job-runs.run.recovered'],
  jobs: ['nightly-report'],
  notifiers: ['dev-log'],
};
const valid = { enabled: true, notifiers, rules: [rule] };

describe('notifications config (spec §19.5): rules are opt-in', () => {
  it('accepts the documented example shapes', () => {
    expect(() => validateNotifications(valid)).not.toThrow();
    expect(() =>
      validateNotifications({
        ...valid,
        source: 'strapi://my-app/job-runs',
        notifiers: {
          ...notifiers,
          'ops-slack': {
            provider: '@acme/slack',
            providerOptions: { webhookUrl: 'x' },
            maxConcurrency: 1,
            sendTimeoutMs: 5000,
          },
        },
        rules: [
          rule,
          {
            name: 'anything-abandoned',
            events: ['job-runs.run.abandoned'],
            jobs: '*',
            notifiers: ['ops-slack'],
            policy: 'every',
          },
        ],
        delivery: { maxAttempts: 5, backoff: { initialMs: 1000 }, retentionDays: 3 },
        dispatch: false,
      })
    ).not.toThrow();
    expect(() => validateNotifications({ enabled: true })).not.toThrow(); // on, no rules: sends nothing
  });

  it.each([
    [{ ...valid, rules: [{ ...rule, events: undefined }] }, 'rule "nightly-failures" needs events'],
    [{ ...valid, rules: [{ ...rule, events: [] }] }, 'rule "nightly-failures" needs events'],
    [{ ...valid, rules: [{ ...rule, events: ['job-runs.run.*'] }] }, "events can't use a wildcard"],
    [{ ...valid, rules: [{ ...rule, events: ['*'] }] }, "events can't use a wildcard"],
    [
      { ...valid, rules: [{ ...rule, events: ['job-runs.run.exploded'] }] },
      'unknown event type "job-runs.run.exploded"',
    ],
    [
      { ...valid, rules: [{ ...rule, events: ['job-runs.notification.test'] }] },
      'only sent by the test action',
    ],
    [{ ...valid, rules: [{ ...rule, jobs: undefined }] }, 'rule "nightly-failures" needs jobs'],
    [{ ...valid, rules: [{ ...rule, jobs: [] }] }, 'rule "nightly-failures" needs jobs'],
    [{ ...valid, rules: [{ ...rule, jobs: 'all' }] }, 'rule "nightly-failures" needs jobs'],
    [{ ...valid, rules: [{ ...rule, notifiers: ['nobody'] }] }, 'unknown notifier "nobody"'],
    [
      { ...valid, rules: [{ ...rule, policy: 'sometimes' }] },
      'policy must be "on-change" or "every"',
    ],
    [{ ...valid, rules: [rule, rule] }, 'two rules are named "nightly-failures"'],
    [{ ...valid, rules: [{ ...rule, name: '' }] }, '.rules[0] needs a name'],
    [
      { ...valid, rules: [{ ...rule, channel: 'x' }] },
      'rule "nightly-failures" has unknown keys: channel',
    ],
    [
      { ...valid, notifiers: { 'Dev Log': { provider: 'log' } } },
      `"Dev Log" isn't a valid notifier name`,
    ],
    [
      { ...valid, notifiers: { 'dev-log': {} } },
      '.notifiers.dev-log.provider must be a non-empty string',
    ],
    [
      { ...valid, notifiers: { 'dev-log': { provider: 'log', maxConcurrency: 0 } } },
      'maxConcurrency must be an integer from 1',
    ],
    [
      { ...valid, notifiers: { 'dev-log': { provider: 'log', retries: 3 } } },
      '.notifiers.dev-log has unknown keys: retries',
    ],
    [{ ...valid, delivery: { maxAttempts: 0 } }, '.delivery.maxAttempts must be an integer from 1'],
    [
      { ...valid, delivery: { backoff: { initialMs: 5000, maxMs: 10 } } },
      '.delivery.backoff.maxMs must be an integer from initialMs',
    ],
    [{ ...valid, enabled: 'yes' }, '.enabled must be true or false'],
    [{ ...valid, channels: {} }, 'config.notifications has unknown keys: channels'],
  ])('rejects %j', (config, message) => {
    expect(() => validateNotifications(config)).toThrow(message);
  });

  it('never echoes option values', () => {
    const secret = 'https://hooks.slack.example/T000/B000/very-secret';
    try {
      validateNotifications({
        ...valid,
        notifiers: {
          'ops-slack': { provider: 'x', providerOptions: { webhookUrl: secret }, oops: 1 },
        },
      });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
      return;
    }
    throw new Error('expected a validation error');
  });

  it('fills in the defaults, including nested delivery settings', () => {
    expect(
      notificationsConfig({ enabled: true, delivery: { backoff: { initialMs: 1000 } } as never })
    ).toEqual({
      enabled: true,
      notifiers: {},
      rules: [],
      delivery: {
        maxAttempts: 8,
        backoff: { initialMs: 1000, maxMs: 3_600_000 },
        retentionDays: 7,
      },
      dispatch: true,
    });
  });
});
