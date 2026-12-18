import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import config, { KNOWN_KEYS, POSTGRES_ADVISORY_DEFAULTS, validateConfig } from './index';

/**
 * The adopter README repeats the notifications config (`sync:notifier-config`). This checks the
 * example still passes the plugin's real config validation, so the copy can't drift silently.
 */
const readme = readFileSync(join(__dirname, '..', '..', '..', 'README.md'), 'utf8');

const section = (id: string) => {
  const start = readme.indexOf(`<!-- sync:${id}`);
  const end = readme.indexOf(`<!-- /sync:${id} -->`);
  if (start === -1 || end === -1) throw new Error(`README has no sync:${id} section`);
  return readme.slice(start, end);
};

describe('README notification examples (sync markers)', () => {
  it('the sync:notifier-config example passes config validation', () => {
    const code = /```ts\n([\s\S]*?)```/.exec(section('notifier-config'))?.[1] ?? '';
    // `export default ({ env }) => ({ … });` from our own README, run as a factory.
    const factory = new Function(
      `return ${code
        .replace(/^\s*\/\/.*$/m, '')
        .replace('export default', '')
        .trim()
        .replace(/;$/, '')}`
    )() as (deps: {
      env: (name: string) => string;
    }) => Record<string, { config: Record<string, unknown> }>;
    const plugins = factory({ env: (name) => `value-of-${name}` });
    const config = plugins['job-runs']?.config;
    expect(config?.notifications).toBeDefined();
    expect(() =>
      validateConfig({
        runStore: { provider: 'strapi-db' },
        logStore: { provider: 'strapi-db' },
        ...config,
      })
    ).not.toThrow();
  });

  it('documents every notification option the plugin accepts, and no others', () => {
    const table = section('notifier-config');
    const documented = [...table.matchAll(/^\| `(notifications\.[^`]+)` \|/gm)].map((m) => m[1]);
    expect(documented.sort()).toEqual(
      [
        'notifications.enabled',
        'notifications.notifiers.<name>.provider',
        'notifications.notifiers.<name>.providerOptions',
        'notifications.notifiers.<name>.maxConcurrency',
        'notifications.notifiers.<name>.sendTimeoutMs',
        'notifications.rules[].name',
        'notifications.rules[].events',
        'notifications.rules[].jobs',
        'notifications.rules[].notifiers',
        'notifications.rules[].policy',
        'notifications.delivery',
        'notifications.dispatch',
        'notifications.source',
      ].sort()
    );
  });

  it('has a sync:custom-notifier section with a module that has init()', () => {
    expect(section('custom-notifier')).toMatch(/init\(options\)/);
  });
});

/**
 * The configuration is part of what 1.0 freezes (spec §16, "What 1.0 freezes"), and the API
 * reports can't see it: config isn't a TypeScript export. So the options and their defaults are
 * checked here. Changing a default or an option is then a reviewed change to this test, the README
 * and the spec's §14 together.
 */
describe('configuration (frozen at 1.0)', () => {
  const configTable = () => {
    const start = readme.indexOf('## Configuration');
    const end = readme.indexOf('### ', start);
    return readme.slice(start, end);
  };

  it('the README documents every top-level option, and no others', () => {
    const documented = [...configTable().matchAll(/^\| `([A-Za-z]+)` \|/gm)].map((m) => m[1]);
    expect(documented.sort()).toEqual([...KNOWN_KEYS].sort());
  });

  it('the defaults are the ones the README and spec §14 give', () => {
    expect(POSTGRES_ADVISORY_DEFAULTS).toEqual({
      mode: 'transaction',
      maxConnections: 2,
      keepAliveMs: 10_000,
    });
    expect(config.default).toMatchInlineSnapshot(`
      {
        "abandoned": {
          "afterIntervals": 3,
          "markFailed": false,
        },
        "heartbeatIntervalMs": 30000,
        "lock": {
          "provider": "auto",
        },
        "logBatch": {
          "intervalMs": 2000,
          "size": 50,
        },
        "logLimits": {
          "maxContextBytes": 4096,
          "maxEntriesPerRun": 1000,
          "maxMessageBytes": 2048,
        },
        "logStore": {
          "provider": "strapi-db",
        },
        "maintenance": {
          "schedule": "0 0 * * * *",
        },
        "maxDataBytes": 16384,
        "minLogLevel": "info",
        "notifications": {
          "delivery": {
            "backoff": {
              "initialMs": 5000,
              "maxMs": 3600000,
            },
            "maxAttempts": 8,
            "retentionDays": 7,
          },
          "dispatch": true,
          "enabled": false,
          "notifiers": {},
          "rules": [],
        },
        "redactKeys": [],
        "retention": {
          "days": 30,
          "maxRuns": 500,
        },
        "runStore": {
          "provider": "strapi-db",
        },
        "shutdownGraceMs": 20000,
        "storeTimeoutMs": 5000,
        "timeoutGraceMs": 30000,
      }
    `);
  });
});
