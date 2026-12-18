import type { Core } from '@strapi/strapi';
import type {
  LockAcquireOptions,
  LockHandle,
  LockProvider,
} from '@thinklogicinc/job-runs-provider-kit';

import { type LockConfig, postgresAdvisoryOptions } from '../config';
import { lockKey, PLUGIN_ID } from '../constants';
import type { JobDefinition } from '../jobs/types';
import { createNoneLock } from '../providers/none';
import { createPostgresAdvisoryLock } from '../providers/postgres-advisory';
import { pluginLogger, resolveProvider } from '../providers/resolve';
import { errorText, withTimeout } from '../runtime/best-effort';

/** The job name in a `job-runs:<jobName>` key. */
const jobOf = (key: string) => key.slice(lockKey('').length);

type BuiltIns = Record<string, (strapi: Core.Strapi) => LockProvider>;

/** Knex's default pool size, used when the app's database config doesn't set one. */
const KNEX_DEFAULT_POOL_MAX = 10;

/** The built-in lock providers. `postgres-advisory` takes its options from `config.lock`. */
const builtIns = (configured: LockConfig): BuiltIns => ({
  none: () => createNoneLock(),
  'postgres-advisory': (strapi) =>
    createPostgresAdvisoryLock(
      {
        knex: strapi.db.connection,
        log: pluginLogger(strapi, 'lock postgres-advisory'),
        poolMax:
          (strapi.config.get('database.connection.pool.max') as number | undefined) ??
          KNEX_DEFAULT_POOL_MAX,
      },
      postgresAdvisoryOptions(configured.providerOptions)
    ),
});

/** What `auto` picks (spec §3.1): `postgres-advisory` on Postgres, otherwise `none`. */
export const autoLockProvider = (client: string) =>
  client === 'postgres' ? 'postgres-advisory' : 'none';

export interface LockService {
  /** Resolves `config.lock`. Called in `bootstrap` (the database isn't ready in `register`). */
  init(): Promise<void>;
  ready(): boolean;
  /** The resolved provider's name (`auto` already replaced). */
  name(): string;
  provider(): LockProvider;
  /**
   * Takes a lock through the resolved provider, counting the handle as held until it's released
   * or `lost` fires. The runner takes every singleton lock through here.
   */
  tryAcquire(key: string, opts: LockAcquireOptions): Promise<LockHandle | null>;
  /** How many locks this instance holds now (for the settings page; UI-043). */
  held(): number;
  /**
   * Startup checks for singleton jobs (spec §7): one warning when `none` is in use, and a warning
   * for each group of lock keys that collide in the backend. Called in bootstrap with every job,
   * and for each job registered later. Never throws: a failed check is only logged.
   */
  checkJobs(jobs: readonly JobDefinition[], added?: JobDefinition): Promise<void>;
  destroy(): Promise<void>;
}

const lock = ({ strapi }: { strapi: Core.Strapi }): LockService => {
  let active: { name: string; provider: LockProvider } | null = null;
  let warnedNone = false;
  /** The handles taken through `tryAcquire` and not yet released or lost. */
  const live = new Set<LockHandle>();

  /** Counts `handle` until it's released or lost; the caller gets a handle that stops the count. */
  const counted = (handle: LockHandle): LockHandle => {
    if (handle.lost.aborted) return handle; // already lost: not held
    live.add(handle);
    const forget = () => {
      live.delete(handle);
    };
    handle.lost.addEventListener('abort', forget, { once: true });
    return {
      lost: handle.lost,
      async release() {
        forget();
        handle.lost.removeEventListener('abort', forget);
        await handle.release();
      },
    };
  };

  const config = <T>(key: string) => strapi.plugin(PLUGIN_ID).config(key) as T;
  const notReady = () => new Error('job-runs: the lock is used before bootstrap finished');

  return {
    async init() {
      const configured = config<LockConfig>('lock');
      const client = String(strapi.db.dialect.client);
      const name = configured.provider === 'auto' ? autoLockProvider(client) : configured.provider;
      if (name === 'postgres-advisory' && client !== 'postgres') {
        throw new Error(
          `job-runs: config.lock.provider "postgres-advisory" needs Postgres, but the database is ${client}`
        );
      }
      const provider = await resolveProvider(
        strapi,
        'lock',
        { ...configured, provider: name },
        builtIns(configured)
      );
      active = { name, provider };
      strapi.log.debug(`[job-runs] singleton jobs use the ${name} lock`);
    },

    ready: () => active !== null,

    name() {
      if (!active) throw notReady();
      return active.name;
    },

    provider() {
      if (!active) throw notReady();
      return active.provider;
    },

    async tryAcquire(key, opts) {
      if (!active) throw notReady();
      const handle = await active.provider.tryAcquire(key, opts);
      return handle ? counted(handle) : null;
    },

    held: () => live.size,

    async checkJobs(jobs, added) {
      const current = active;
      if (!current) return;
      const singletons = jobs.filter((job) => job.singleton === true);
      if (singletons.length === 0 || (added && added.singleton !== true)) return;

      if (current.name === 'none' && !warnedNone) {
        warnedNone = true;
        strapi.log.warn(
          `[job-runs] singleton jobs (${singletons.map((j) => j.name).join(', ')}) use the none ` +
            'lock: they are not protected from running on several instances at once. Use ' +
            'Postgres (lock: auto) or configure a lock provider.'
        );
      }

      const { keyCollisions } = current.provider;
      if (!keyCollisions) return;
      const keys = singletons.map((job) => lockKey(job.name));
      try {
        const groups = await withTimeout(
          () => keyCollisions.call(current.provider, keys),
          config<number>('storeTimeoutMs')
        );
        const addedKey = added ? lockKey(added.name) : undefined;
        for (const group of groups) {
          if (addedKey && !group.includes(addedKey)) continue; // already reported
          strapi.log.warn(
            `[job-runs] these singleton jobs share one lock in the ${current.name} backend, so ` +
              `they never run at the same time: ${group.map(jobOf).join(', ')}. Rename one to ` +
              'separate them.'
          );
        }
      } catch (error) {
        strapi.log.warn(`[job-runs] couldn't check lock keys for collisions: ${errorText(error)}`);
      }
    },

    async destroy() {
      const current = active;
      active = null;
      live.clear();
      await current?.provider.destroy?.();
    },
  };
};

export default lock;
