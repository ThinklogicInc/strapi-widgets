import type { Core } from '@strapi/strapi';

import { PLUGIN_ID, STORE_SETTINGS_KEY } from '../constants';

/**
 * Adapter: relies on Strapi internals that are not a documented plugin API — the core store's
 * uid (`strapi::core-store`), its table and key format (`plugin_<name>_<key>`), and
 * `strapi.db.dialect.client`. A Strapi release that changes them has this one place to fix.
 */
const CORE_STORE_UID = 'strapi::core-store';
const CORE_STORE_TABLE = 'strapi_core_store_settings';
export const TREE_LOCK_KEY = `plugin_${PLUGIN_ID}_${STORE_SETTINGS_KEY}`;

/** The minimal knex surface this lock needs; the transaction Strapi hands to `db.transaction`. */
export type LockTransaction = (table: string) => {
  select(column: string): {
    where(where: Record<string, unknown>): { forUpdate(): Promise<unknown[]> };
  };
};

/**
 * Takes the database lock that serializes tree changes across Strapi instances: a row lock
 * (`SELECT … FOR UPDATE`) on the plugin's settings row in the core store, held until the
 * transaction ends. It must be the transaction's first statement, so on MySQL (REPEATABLE READ)
 * the snapshot is taken after the lock, and on PostgreSQL (READ COMMITTED) every later read sees
 * what the previous holder committed.
 *
 * SQLite needs no lock: it allows one writer, and several Strapi processes on one SQLite file are
 * not a supported deployment.
 *
 * The settings row is written at bootstrap (settings.seedFromConfig). If it is missing anyway,
 * `seed` writes it inside this transaction and the lock is taken again; locking zero rows would
 * otherwise lock nothing and silently drop the protection.
 */
export const lockTree = async (
  strapi: Core.Strapi,
  trx: LockTransaction,
  seed: () => Promise<unknown>
): Promise<void> => {
  const client: string = (strapi.db as any).dialect?.client ?? '';
  if (client === 'sqlite' || client === 'better-sqlite3') {
    return;
  }

  const table: string =
    (strapi.db.metadata.get(CORE_STORE_UID as any) as any)?.tableName ?? CORE_STORE_TABLE;
  const lock = () => trx(table).select('id').where({ key: TREE_LOCK_KEY }).forUpdate();

  if ((await lock()).length > 0) {
    return;
  }
  await seed();
  if ((await lock()).length === 0) {
    throw new Error(`[content-tree] the tree lock row ${TREE_LOCK_KEY} could not be created`);
  }
};
