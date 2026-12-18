import type { Knex } from '../providers/postgres-advisory/shared';

/**
 * The plugin's only use of Knex's connection-level internals (`knex.client.acquireConnection`,
 * `releaseConnection`, `destroyRawConnection` and the `__knex__disposed` marker), for the
 * `postgres-advisory` session mode, which keeps one connection out of the pool (spec §7, spike
 * S9b). Knex 3 is what Strapi 5 ships. The Postgres compatibility leg runs job-runs in session
 * mode (compat/app/config/plugins.ts), so a Strapi or Knex upgrade that changes these fails there.
 */

/** A connection taken out of Knex's pool. Opaque outside this file. */
export interface RawConnection {
  readonly __rawConnection: unique symbol;
}

interface KnexClientInternals {
  acquireConnection(): Promise<unknown>;
  releaseConnection(connection: unknown): Promise<void>;
  destroyRawConnection(connection: unknown): Promise<void>;
}

const client = (knex: Knex) => (knex as unknown as { client: KnexClientInternals }).client;

/** Takes a connection out of the pool; it stays out until `giveBack` or `discard`. */
export const takeConnection = async (knex: Knex): Promise<RawConnection> =>
  (await client(knex).acquireConnection()) as RawConnection;

/** Runs one query on that connection (Knex's public `.connection()`; bound parameters only). */
export const queryOn = (
  knex: Knex,
  connection: RawConnection,
  sql: string,
  bindings: string[] = []
) => knex.raw(sql, bindings).connection(connection as never) as PromiseLike<unknown>;

/** Returns a healthy connection to the pool. */
export const giveBack = (knex: Knex, connection: RawConnection) =>
  client(knex).releaseConnection(connection);

/**
 * Ends the connection's session now (Postgres then releases every session lock it held), and
 * marks it so the pool drops it instead of handing it out again. Never rejects.
 */
export const discard = async (knex: Knex, connection: RawConnection, reason: string) => {
  const raw = connection as unknown as { __knex__disposed?: unknown };
  raw.__knex__disposed ??= `job-runs: ${reason}`;
  await client(knex)
    .destroyRawConnection(connection)
    .catch(() => {});
  await client(knex)
    .releaseConnection(connection)
    .catch(() => {});
};
