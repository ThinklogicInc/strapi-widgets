import type { Core } from '@strapi/strapi';
import type { HealthStatus } from '@thinklogicinc/job-runs-provider-kit';

import { apiContext } from '../api/context';
import * as validate from '../api/validate';
import {
  abandonedConfig,
  logBatch,
  logLimits,
  maintenanceConfig,
  type NotificationsConfig,
  notificationsConfig,
  postgresAdvisoryOptions,
  type RedactFunction,
} from '../config';
import { PLUGIN_ID } from '../constants';
import { errorText, withTimeout } from '../runtime/best-effort';
import type { LockService } from '../services/lock';
import type { NotifierRegistry } from '../services/notifiers';
import { withoutOptionValues } from '../services/notifiers';
import { type Ctx, handle } from './handle';

const MAX_DETAIL = 200;

/**
 * `GET /settings` (spec §11; `read`): the effective configuration and the providers' health, for
 * the read-only settings page. Built from an allow-list of fields: `providerOptions` (which can
 * hold connection strings and tokens) are never copied, so they can't leak by accident.
 */
const settings = ({ strapi }: { strapi: Core.Strapi }) => ({
  find: handle(strapi, async (ctx: Ctx) => {
    validate.onlyQuery(ctx.query, []);
    const api = apiContext(strapi);
    const plugin = strapi.plugin(PLUGIN_ID);
    const config = <T>(key: string) => plugin.config(key) as T;
    const timeout = config<number>('storeTimeoutMs');

    /** A provider's own health check, limited in time; its detail never repeats its options. */
    const health = async (
      check: (() => Promise<HealthStatus>) | undefined,
      options: unknown
    ): Promise<{ ok: boolean | null; detail: string | null }> => {
      if (!check) return { ok: null, detail: 'not reported' };
      try {
        const status = await withTimeout(check, timeout);
        const detail = status.detail
          ? withoutOptionValues(status.detail, options).slice(0, MAX_DETAIL)
          : null;
        return { ok: status.ok === true, detail };
      } catch (error) {
        return {
          ok: false,
          detail: withoutOptionValues(errorText(error), options).slice(0, MAX_DETAIL),
        };
      }
    };

    const runStore = api.runStore();
    const logStore = api.logStore();
    const lock = plugin.service('lock') as LockService;
    const lockConfig = config<{ provider: string; providerOptions?: Record<string, unknown> }>(
      'lock'
    );
    const lockName = lock.ready() ? lock.name() : null;
    const lockProvider = lock.ready() ? lock.provider() : null;
    const notifications = notificationsConfig(
      config<Partial<NotificationsConfig>>('notifications')
    );
    const notifiers = plugin.service('notifiers') as NotifierRegistry;
    const storeOptions = (key: string) =>
      config<{ providerOptions?: unknown }>(key).providerOptions;

    const [runHealth, logHealth, lockHealth, notifierHealth] = await Promise.all([
      health(runStore.healthCheck?.bind(runStore), storeOptions('runStore')),
      health(logStore.healthCheck?.bind(logStore), storeOptions('logStore')),
      health(lockProvider?.healthCheck?.bind(lockProvider), lockConfig.providerOptions),
      Promise.all(
        notifiers.list().map(async (active) => ({
          name: active.name,
          health: await health(
            active.notifier.healthCheck?.bind(active.notifier),
            notifications.notifiers[active.name]?.providerOptions
          ),
        }))
      ),
    ]);

    const advisory =
      lockName === 'postgres-advisory' ? postgresAdvisoryOptions(lockConfig.providerOptions) : null;
    const instance = api.instance();
    ctx.body = {
      data: {
        instance,
        stores: {
          run: { ...instance.runStore, capabilities: runStore.capabilities, health: runHealth },
          log: { ...instance.logStore, capabilities: logStore.capabilities, health: logHealth },
        },
        lock: {
          provider: lockName,
          configured: lockConfig.provider,
          capabilities: lockProvider?.capabilities ?? null,
          // Locks this instance holds now (UI-043): counted by the lock service, for any provider.
          held: lock.ready() ? lock.held() : null,
          health: lockHealth,
          // postgres-advisory's own settings (none are secret); other providers' options are theirs.
          mode: advisory?.mode ?? null,
          maxConnections: advisory?.mode === 'transaction' ? advisory.maxConnections : null,
          keepAliveMs: advisory?.keepAliveMs ?? null,
          poolMax:
            advisory?.mode === 'transaction'
              ? ((strapi.config.get('database.connection.pool.max') as number | undefined) ?? 10)
              : null,
        },
        runs: {
          heartbeatIntervalMs: config<number>('heartbeatIntervalMs'),
          storeTimeoutMs: timeout,
          timeoutGraceMs: config<number>('timeoutGraceMs'),
          shutdownGraceMs: config<number>('shutdownGraceMs'),
          maxDataBytes: config<number>('maxDataBytes'),
          retention: config<Record<string, unknown>>('retention'),
          abandoned: abandonedConfig(config('abandoned')),
          maintenance: maintenanceConfig(config('maintenance')),
          redactKeys: config<string[]>('redactKeys'),
          customRedact: typeof config<RedactFunction | undefined>('redact') === 'function',
        },
        logs: {
          minLogLevel: config<string>('minLogLevel'),
          limits: logLimits(config('logLimits')),
          batch: logBatch(config('logBatch')),
        },
        notifications: {
          enabled: notifications.enabled,
          dispatch: notifications.dispatch,
          source: notifications.source ?? null,
          delivery: notifications.delivery,
          notifiers: Object.entries(notifications.notifiers).map(([name, entry]) => ({
            name,
            provider: entry.provider,
            maxConcurrency: notifiers.get(name)?.maxConcurrency ?? entry.maxConcurrency ?? null,
            sendTimeoutMs: notifiers.get(name)?.sendTimeoutMs ?? entry.sendTimeoutMs ?? null,
            health: notifierHealth.find((n) => n.name === name)?.health ?? {
              ok: null,
              detail: 'not started',
            },
          })),
          rules: notifications.rules.map((rule) => ({
            name: rule.name,
            events: rule.events,
            jobs: rule.jobs,
            notifiers: rule.notifiers,
            policy: rule.policy ?? 'on-change',
          })),
        },
      },
    };
  }),
});

export default settings;
