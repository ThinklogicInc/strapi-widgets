import type { Core } from '@strapi/strapi';
import type { PluginLogger } from '@thinklogicinc/job-runs-provider-kit';

/** Strapi's Knex instance (`strapi.db.connection`), typed without importing knex. */
export type Knex = Core.Strapi['db']['connection'];
/** The part of a Knex transaction the locks use (Knex's overloads don't infer well). */
export interface KnexTransaction {
  raw(sql: string, bindings?: readonly unknown[]): PromiseLike<unknown>;
  commit(): Promise<unknown>;
  rollback(): Promise<unknown>;
}

/** Opens a transaction with no handler: it stays open until commit or rollback. */
export const openTransaction = async (knex: Knex) =>
  (await knex.transaction()) as unknown as KnexTransaction;

export interface AdvisoryDeps {
  /** The database the locks live in: `strapi.db.connection`, or a test's own Knex. */
  knex: Knex;
  log: PluginLogger;
}

/**
 * Both lock functions take two 32-bit keys: a constant namespace and the hashed lock key. The
 * key is always a bound parameter, never part of the SQL (spec §7, OWASP A05).
 */
export const KEY_ARGS = "hashtext('job-runs'), hashtext(?)";

/** The `code` the runner recognises as "at the provider's own limit" (ADR-0010 B19). */
export const capacityError = (message: string) =>
  Object.assign(new Error(message), { code: 'lock-capacity' as const });

/** First line of an error, short: driver errors can be long and multi-line. */
export const reason = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0]?.slice(0, 200) ?? '';

/** The `acquired` column of `select pg_try_…(…) as acquired`, from a node-postgres result. */
export const acquired = (result: unknown) =>
  (result as { rows?: Array<{ acquired?: unknown }> }).rows?.[0]?.acquired === true;

/**
 * `keyCollisions()` (ADR-0010 B22): keys whose `hashtext` is the same, in one query. Two such
 * jobs would share one advisory lock.
 */
export const keyCollisions = async (knex: Knex, keys: string[]): Promise<string[][]> => {
  if (keys.length < 2) return [];
  const result = (await knex.raw(
    'select k as key, hashtext(k) as hash from unnest(?::text[]) as k',
    [keys]
  )) as { rows: Array<{ key: string; hash: number }> };
  const byHash = new Map<number, string[]>();
  for (const { key, hash } of result.rows) {
    const group = byHash.get(hash) ?? [];
    if (!group.includes(key)) group.push(key);
    byHash.set(hash, group);
  }
  return [...byHash.values()].filter((group) => group.length > 1);
};
