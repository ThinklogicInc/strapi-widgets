import { describe, expect, it } from 'vitest';

import config, {
  logBatch,
  logLimits,
  POSTGRES_ADVISORY_DEFAULTS,
  postgresAdvisoryOptions,
  validateConfig,
} from './index';

const valid = { runStore: { provider: 'strapi-db' }, logStore: { provider: 'strapi-db' } };

describe('config validation (spec §14, spike S10)', () => {
  it('accepts built-in and package providers, with options', () => {
    expect(() => validateConfig(valid)).not.toThrow();
    expect(() =>
      validateConfig({
        ...valid,
        logStore: { provider: '@acme/job-runs-logs', providerOptions: { url: 'x' } },
      })
    ).not.toThrow();
  });

  it.each([
    [null, 'config must be an object'],
    [{ ...valid, outbox: { enabled: true } }, 'unknown config keys: outbox'],
    [{ ...valid, runStore: 'strapi-db' }, 'config.runStore must be an object'],
    [
      { ...valid, runStore: { provider: '' } },
      'config.runStore.provider must be a non-empty string',
    ],
    [
      { ...valid, logStore: { provider: 'x', providerOptions: [] } },
      'config.logStore.providerOptions must be an object',
    ],
    [
      { ...valid, logStore: { provider: 'x', option: 1 } },
      'config.logStore has unknown keys: option',
    ],
    [{ ...valid, heartbeatIntervalMs: 999 }, 'config.heartbeatIntervalMs must be an integer'],
    [{ ...valid, storeTimeoutMs: 1.5 }, 'config.storeTimeoutMs must be an integer'],
    [{ ...valid, maxDataBytes: 2 ** 31 }, 'config.maxDataBytes must be an integer'],
    [{ ...valid, redactKeys: ['ok', ''] }, 'config.redactKeys must be a list of non-empty strings'],
    [{ ...valid, redact: 'mask' }, 'config.redact must be a function'],
    [{ ...valid, lock: 'auto' }, 'config.lock must be an object like { provider: "auto" }'],
    [{ ...valid, lock: { provider: '' } }, 'config.lock.provider must be a non-empty string'],
    [{ ...valid, lock: { provider: 'auto', ttl: 1 } }, 'config.lock has unknown keys: ttl'],
    [
      { ...valid, lock: { provider: 'postgres-advisory', providerOptions: { mode: 'row' } } },
      'config.lock.providerOptions.mode must be "transaction" or "session"',
    ],
    [
      { ...valid, lock: { provider: 'auto', providerOptions: { maxConnections: 0 } } },
      'config.lock.providerOptions.maxConnections must be an integer from 1 to 100',
    ],
    [
      { ...valid, lock: { provider: 'postgres-advisory', providerOptions: { keepAliveMs: 500 } } },
      'config.lock.providerOptions.keepAliveMs must be an integer from 1000',
    ],
    [
      { ...valid, lock: { provider: 'postgres-advisory', providerOptions: { pool: 3 } } },
      'config.lock.providerOptions has unknown keys: pool',
    ],
    [
      { ...valid, lock: { provider: 'none', providerOptions: { mode: 'session' } } },
      'the none lock takes no options',
    ],
  ])('rejects %j', (config, message) => {
    expect(() => validateConfig(config)).toThrow(message);
  });

  it('accepts the runner options', () => {
    expect(() =>
      validateConfig({
        ...valid,
        heartbeatIntervalMs: 1000,
        storeTimeoutMs: 100,
        maxDataBytes: 1024,
        redactKeys: ['iban'],
        redact: (value: unknown) => value,
      })
    ).not.toThrow();
  });

  it('never echoes option values (they can hold secrets)', () => {
    const secret = 'super-secret-token';
    try {
      validateConfig({
        ...valid,
        logStore: { provider: 'x', providerOptions: { token: secret }, oops: 1 },
      });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
      return;
    }
    throw new Error('expected a validation error');
  });

  it('accepts the lock providers and fills in postgres-advisory defaults', () => {
    for (const lock of [
      { provider: 'auto' },
      { provider: 'none' },
      { provider: 'postgres-advisory', providerOptions: { mode: 'session', keepAliveMs: 1000 } },
      { provider: '@acme/job-runs-redis-lock', providerOptions: { url: 'x' } },
    ]) {
      expect(() => validateConfig({ ...valid, lock })).not.toThrow();
    }
    expect(config.default.lock).toEqual({ provider: 'auto' });
    expect(postgresAdvisoryOptions()).toEqual(POSTGRES_ADVISORY_DEFAULTS);
    expect(postgresAdvisoryOptions({ mode: 'session' })).toEqual({
      mode: 'session',
      maxConnections: 2,
      keepAliveMs: 10_000,
    });
  });

  it.each([
    [{ minLogLevel: 'trace' }, 'config.minLogLevel must be one of debug, info, warn, error'],
    [{ logLimits: 5 }, 'config.logLimits must be an object'],
    [{ logLimits: { maxLines: 5 } }, 'config.logLimits has unknown keys: maxLines'],
    [
      { logLimits: { maxEntriesPerRun: 0 } },
      'config.logLimits.maxEntriesPerRun must be an integer from 1',
    ],
    [
      { logLimits: { maxMessageBytes: 100 } },
      'config.logLimits.maxMessageBytes must be an integer from 256',
    ],
    [{ logBatch: { intervalMs: 50 } }, 'config.logBatch.intervalMs must be an integer from 100'],
    [{ logBatch: { size: 1001 } }, 'config.logBatch.size must be an integer from 1 to 1000'],
  ])('rejects log option %j', (extra, message) => {
    expect(() => validateConfig({ ...valid, ...extra })).toThrow(message);
  });

  it('accepts partial log options, with the defaults filling the rest', () => {
    expect(() =>
      validateConfig({
        ...valid,
        minLogLevel: 'debug',
        logLimits: { maxEntriesPerRun: 50 },
        logBatch: {},
      })
    ).not.toThrow();
    expect(logLimits({ maxEntriesPerRun: 50 })).toEqual({
      maxEntriesPerRun: 50,
      maxMessageBytes: 2048,
      maxContextBytes: 4096,
    });
    expect(logBatch(undefined)).toEqual({ intervalMs: 2000, size: 50 });
  });

  it.each([
    [{ retention: { days: 0 } }, 'config.retention.days must be an integer from 1 to 3650'],
    [{ retention: { keep: 5 } }, 'config.retention has unknown keys: keep'],
    [
      { abandoned: { afterIntervals: 1 } },
      'config.abandoned.afterIntervals must be an integer from 2',
    ],
    [{ abandoned: { markFailed: 'yes' } }, 'config.abandoned.markFailed must be true or false'],
    [{ abandoned: { after: 3 } }, 'config.abandoned has unknown keys: after'],
    [
      { maintenance: { schedule: '' } },
      'config.maintenance.schedule must be a cron expression string',
    ],
    [{ maintenance: { enabled: false } }, 'config.maintenance has unknown keys: enabled'],
  ])('rejects maintenance option %j', (extra, message) => {
    expect(() => validateConfig({ ...valid, ...extra })).toThrow(message);
  });

  it('accepts maintenance options, including retention that keeps everything', () => {
    expect(() =>
      validateConfig({
        ...valid,
        retention: {},
        abandoned: { markFailed: true },
        maintenance: { schedule: '0 30 3 * * *' },
      })
    ).not.toThrow();
  });
});
