import type { Core } from '@strapi/strapi';

import { type LockTransaction, lockTree } from '../adapters/tree-db-lock';
import { PLUGIN_ID } from '../constants';
import { treeLock } from './mutex';

/**
 * Runs one change to the folder tree, its placements or the settings that bound it (maxDepth),
 * so that its checks (depth, no cycles, unique sibling names, next order) and its writes see a
 * tree nobody else is changing:
 *
 * - inside this Strapi process, one change at a time (`treeLock`), so requests queue in memory
 *   instead of holding database connections while they wait;
 * - across Strapi instances sharing the database, one change at a time: the work runs in a
 *   transaction whose first statement takes a row lock (adapters/tree-db-lock.ts). Another
 *   instance waits at that lock until this transaction commits or rolls back.
 *
 * `strapi.db.transaction` calls inside `work` join this transaction (Strapi reuses the current
 * one), so the services' own transactions stay as they are.
 */
export const runTreeChange = <T>(strapi: Core.Strapi, work: () => Promise<T>): Promise<T> =>
  treeLock.run(() =>
    strapi.db.transaction(async ({ trx }) => {
      await lockTree(strapi, trx as unknown as LockTransaction, () =>
        strapi.plugin(PLUGIN_ID).service('settings').seedFromConfig()
      );
      return work();
    })
  ) as Promise<T>;
