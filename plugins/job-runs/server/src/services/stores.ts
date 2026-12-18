import type { Core } from '@strapi/strapi';
import type { LogStore, RunStore } from '@thinklogicinc/job-runs-provider-kit';

import type { StoreConfig } from '../config';
import { PLUGIN_ID } from '../constants';
import { resolveProvider } from '../providers/resolve';
import { createStrapiDbLogStore, createStrapiDbRunStore } from '../providers/strapi-db';

/**
 * The run and log stores this instance uses (spec §3). Resolved once in `bootstrap` (the database
 * isn't ready in `register`) and closed in `destroy`.
 */
const stores = ({ strapi }: { strapi: Core.Strapi }) => {
  let active: { runStore: RunStore; logStore: LogStore } | null = null;

  const notReady = () => new Error('job-runs: the stores are used before bootstrap finished');

  return {
    async init() {
      const config = (key: 'runStore' | 'logStore') =>
        strapi.plugin(PLUGIN_ID).config(key) as StoreConfig;
      const runStore = await resolveProvider(strapi, 'runStore', config('runStore'), {
        'strapi-db': createStrapiDbRunStore,
      });
      const logStore = await resolveProvider(strapi, 'logStore', config('logStore'), {
        'strapi-db': createStrapiDbLogStore,
      });
      for (const [name, store] of [
        ['run store', runStore],
        ['log store', logStore],
      ] as const) {
        if (store.capabilities.scope === 'instance') {
          // Spec §3.5: history is per instance (e.g. a local SQLite file).
          strapi.log.warn(`[job-runs] the ${name} keeps history for this app instance only`);
        }
      }
      active = { runStore, logStore };
    },

    runStore(): RunStore {
      if (!active) throw notReady();
      return active.runStore;
    },

    logStore(): LogStore {
      if (!active) throw notReady();
      return active.logStore;
    },

    async destroy() {
      const current = active;
      active = null;
      await current?.runStore.destroy?.();
      await current?.logStore.destroy?.();
    },
  };
};

export default stores;
