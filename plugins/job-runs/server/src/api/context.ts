import { hostname } from 'node:os';

import type { Core } from '@strapi/strapi';
import type { LogStore, Run, RunStore } from '@thinklogicinc/job-runs-provider-kit';

import { adminDisplayNames } from '../adapters/admin-users';
import { type AbandonedConfig, abandonedConfig } from '../config';
import { PLUGIN_ID } from '../constants';
import type { JobRegistry } from '../jobs/types';
import { databaseNow } from '../providers/strapi-db/clock';
import { withTimeout } from '../runtime/best-effort';
import type { LockService } from '../services/lock';
import type { Scheduler } from '../services/scheduler';
import { runFlags } from './present';

/** A store that didn't answer: the controllers turn it into `503`. */
export class StoreUnavailable extends Error {
  /** What the store threw: logged, never sent to the browser. */
  readonly reason: unknown;
  constructor(what: string, reason: unknown) {
    super(`job-runs: the ${what} isn't answering`);
    this.name = 'StoreUnavailable';
    this.reason = reason;
  }
}

/** What the admin controllers need from the plugin, in one place. */
export const apiContext = (strapi: Core.Strapi) => {
  const plugin = strapi.plugin(PLUGIN_ID);
  const config = <T>(key: string) => plugin.config(key) as T;
  const stores = plugin.service('stores') as { runStore(): RunStore; logStore(): LogStore };
  const registry = plugin.service('registry') as JobRegistry;

  /** A store call, limited to `storeTimeoutMs`; an invalid cursor passes through for a `400`. */
  const ask = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await withTimeout(work, config<number>('storeTimeoutMs'));
    } catch (error) {
      if ((error as { code?: unknown })?.code === 'invalid-cursor') throw error;
      throw new StoreUnavailable(what, error);
    }
  };

  const flagSettings = () => {
    const abandoned = abandonedConfig(config<Partial<AbandonedConfig>>('abandoned'));
    return {
      staleAfterMs: abandoned.afterIntervals * config<number>('heartbeatIntervalMs'),
      timeoutGraceMs: config<number>('timeoutGraceMs'),
    };
  };

  return {
    strapi,
    registry,
    runStore: () => stores.runStore(),
    logStore: () => stores.logStore(),
    ask,
    /** The database clock (the `strapi-db` stores' clock), for the derived flags. */
    now: () => databaseNow(strapi),
    flags: (run: Run, now: Date) => runFlags(run, now, flagSettings()),
    names: (runs: Run[]) =>
      adminDisplayNames(
        strapi,
        runs.map((run) => run.triggeredBy).filter((id): id is number => typeof id === 'number')
      ),
    /** "This instance", for the banners (v0.4.1 wireframes). */
    instance: () => {
      const lock = plugin.service('lock') as LockService;
      const lockName = lock.ready() ? lock.name() : null;
      const runStore = stores.runStore();
      const logStore = stores.logStore();
      return {
        host: hostname().slice(0, 255) || 'unknown', // the same name runs record as `instance`
        cronEnabled: (plugin.service('scheduler') as Scheduler).isActive(),
        runStore: {
          provider: config<{ provider: string }>('runStore').provider,
          scope: runStore.capabilities.scope,
        },
        logStore: {
          provider: config<{ provider: string }>('logStore').provider,
          scope: logStore.capabilities.scope,
        },
        lock: { provider: lockName },
        unprotectedSingletons:
          lockName === 'none' && registry.list().some((job) => job.singleton === true),
      };
    },
  };
};

export type ApiContext = ReturnType<typeof apiContext>;
