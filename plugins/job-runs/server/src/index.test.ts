import { describe, expect, it, vi } from 'vitest';

import plugin from './index';

describe('job-runs server', () => {
  it('registers the permissions, resolves the stores and the lock, checks the jobs, attaches the log transport, then starts the scheduler, in bootstrap', async () => {
    const calls: string[] = [];
    const registerMany = vi.fn(async (_actions: unknown[]) => {
      calls.push('permissions');
    });
    const init = vi.fn(async () => {
      calls.push('stores');
    });
    const jobs = [{ name: 'a' }];
    const start = vi.fn((list: unknown) => {
      expect(list).toBe(jobs);
      calls.push('scheduler');
    });
    const lock = {
      init: vi.fn(async () => {
        calls.push('lock');
      }),
      checkJobs: vi.fn(async (list: unknown) => {
        expect(list).toBe(jobs);
        calls.push('lock checks');
      }),
    };
    const logs = {
      start: vi.fn(() => {
        calls.push('logs');
      }),
    };
    const notifiers = {
      init: vi.fn(async () => {
        calls.push('notifiers');
      }),
    };
    const services: Record<string, unknown> = {
      stores: { init },
      lock,
      logs,
      notifiers,
      registry: { list: () => jobs },
      scheduler: { start },
      dispatcher: { start: () => calls.push('dispatcher') },
    };
    const strapi = {
      admin: { services: { permission: { actionProvider: { registerMany } } } },
      plugin: (id: string) => {
        expect(id).toBe('job-runs');
        return { service: (name: string) => services[name] };
      },
    };

    await plugin.bootstrap({ strapi } as unknown as Parameters<typeof plugin.bootstrap>[0]);

    expect(registerMany.mock.calls[0]?.[0]).toEqual([
      { section: 'plugins', displayName: 'Read job runs', uid: 'read', pluginName: 'job-runs' },
      {
        section: 'plugins',
        displayName: 'Trigger jobs and maintenance',
        uid: 'trigger',
        pluginName: 'job-runs',
      },
    ]);
    expect(calls).toEqual([
      'permissions',
      'stores',
      'lock',
      'lock checks',
      'logs',
      'notifiers',
      'scheduler',
      'dispatcher',
    ]);
  });

  it('stops scheduling, shuts the runs down within shutdownGraceMs, then closes everything, in destroy', async () => {
    const calls: string[] = [];
    const services: Record<string, unknown> = {
      scheduler: { stop: () => calls.push('scheduler') },
      dispatcher: { stop: async () => calls.push('dispatcher') },
      runner: { shutdown: async (graceMs: number) => calls.push(`runner ${graceMs}`) },
      logs: { stop: () => calls.push('logs') },
      notifiers: { destroy: async () => calls.push('notifiers') },
      lock: { destroy: async () => calls.push('lock') },
      stores: { destroy: async () => calls.push('stores') },
    };
    const strapi = {
      plugin: () => ({
        service: (name: string) => services[name],
        config: (key: string) => (key === 'shutdownGraceMs' ? 20_000 : undefined),
      }),
    };
    await plugin.destroy({ strapi } as unknown as Parameters<typeof plugin.destroy>[0]);
    expect(calls).toEqual([
      'scheduler',
      'runner 20000',
      'dispatcher',
      'logs',
      'notifiers',
      'lock',
      'stores',
    ]);
  });

  it('has admin routes only, each behind an admin session and one permission (spec §11)', () => {
    expect(Object.keys(plugin).sort()).toEqual([
      'bootstrap',
      'config',
      'controllers',
      'destroy',
      'register',
      'routes',
      'services',
    ]);
    expect(Object.keys(plugin.routes)).toEqual(['admin']); // no Content API routes
    expect(plugin.routes.admin.type).toBe('admin');
    for (const route of plugin.routes.admin.routes) {
      const [session, permissions] = route.config.policies as [
        string,
        { name: string; config: { actions: string[] } },
      ];
      expect(session).toBe('admin::isAuthenticatedAdmin');
      expect(permissions.name).toBe('admin::hasPermissions');
      expect(permissions.config.actions).toEqual([
        route.method === 'GET' ? 'plugin::job-runs.read' : 'plugin::job-runs.trigger',
      ]);
      const [controller, action] = route.handler.split('.') as [string, string];
      const factory = plugin.controllers[controller];
      expect(factory, route.handler).toBeDefined();
      const actions = (factory as (p: { strapi: never }) => Record<string, unknown>)({
        strapi: {} as never,
      });
      expect(typeof actions[action]).toBe('function');
    }
  });

  it('uses the spec §14 defaults, and the validator accepts them', () => {
    expect(plugin.config.default).toEqual({
      runStore: { provider: 'strapi-db' },
      logStore: { provider: 'strapi-db' },
      lock: { provider: 'auto' },
      heartbeatIntervalMs: 30_000,
      storeTimeoutMs: 5_000,
      shutdownGraceMs: 20_000,
      timeoutGraceMs: 30_000,
      maxDataBytes: 16_384,
      redactKeys: [],
      minLogLevel: 'info',
      logLimits: { maxEntriesPerRun: 1000, maxMessageBytes: 2048, maxContextBytes: 4096 },
      logBatch: { intervalMs: 2000, size: 50 },
      retention: { days: 30, maxRuns: 500 },
      abandoned: { afterIntervals: 3, markFailed: false },
      maintenance: { schedule: '0 0 * * * *' },
      notifications: {
        enabled: false,
        notifiers: {},
        rules: [],
        delivery: {
          maxAttempts: 8,
          backoff: { initialMs: 5000, maxMs: 3_600_000 },
          retentionDays: 7,
        },
        dispatch: true,
      },
    });
    expect(() => plugin.config.validator(plugin.config.default)).not.toThrow();
  });

  it('provides its services', () => {
    expect(Object.keys(plugin.services).sort()).toEqual([
      'dispatcher',
      'events',
      'lock',
      'logs',
      'maintenance',
      'notifiers',
      'outbox',
      'registry',
      'runner',
      'scheduler',
      'stores',
    ]);
  });

  it('registers its four tables as raw models with their final index names (spec §4, §19.6), and the maintenance job', () => {
    const added: Array<{ uid: string; tableName: string; indexes: Array<{ name: string }> }> = [];
    const internal: Array<{ name: string; schedule?: string; singleton?: boolean }> = [];
    const strapi = {
      get: (name: string) => (name === 'models' ? { add: (m: never) => added.push(m) } : null),
      plugin: () => ({
        service: (name: string) =>
          ({
            registry: { registerInternal: (job: never) => internal.push(job) },
            maintenance: {
              definition: () => ({
                name: 'job-runs:maintenance',
                schedule: '0 0 * * * *',
                singleton: true,
              }),
            },
            notifiers: { prepare: () => internal.push({ name: 'notifiers prepared' }) },
          })[name],
      }),
    };
    plugin.register({ strapi } as unknown as Parameters<typeof plugin.register>[0]);
    expect(internal).toEqual([
      { name: 'job-runs:maintenance', schedule: '0 0 * * * *', singleton: true },
      { name: 'notifiers prepared' },
    ]);
    expect(added.map((m) => [m.uid, m.tableName, m.indexes.map((i) => i.name)])).toEqual([
      [
        'plugin::job-runs.run',
        'job_runs_runs',
        [
          'job_runs_runs_run_id_uq',
          'job_runs_runs_job_started_idx',
          'job_runs_runs_status_heartbeat_idx',
        ],
      ],
      [
        'plugin::job-runs.log-entry',
        'job_runs_log_entries',
        ['job_runs_log_entries_run_seq_uq', 'job_runs_log_entries_timestamp_idx'],
      ],
      [
        'plugin::job-runs.notification',
        'job_runs_notifications',
        ['job_runs_notifications_id_uq', 'job_runs_notifications_due_idx'],
      ],
      ['plugin::job-runs.job-state', 'job_runs_job_state', ['job_runs_job_state_job_uq']],
    ]);
  });
});
