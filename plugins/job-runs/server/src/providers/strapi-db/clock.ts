import type { Core } from '@strapi/strapi';

/**
 * The database's current time, so every app instance stamps `startedAt` and `heartbeatAt` from the
 * same clock and stale runs are found the same way everywhere (spec §3.4). Returned at millisecond
 * precision, the precision the stores write and compare at.
 */
export const databaseNow = async (strapi: Core.Strapi): Promise<Date> => {
  const knex = strapi.db.connection;
  const client = strapi.db.dialect.client;
  let raw: unknown;
  if (client === 'postgres') {
    const result = await knex.raw('select now() as now');
    raw = result.rows?.[0]?.now;
  } else if (client === 'mysql') {
    const [rows] = await knex.raw(
      "select date_format(utc_timestamp(3), '%Y-%m-%dT%H:%i:%s.%fZ') as now"
    );
    raw = rows?.[0]?.now;
  } else {
    const rows = await knex.raw("select strftime('%Y-%m-%dT%H:%M:%fZ', 'now') as now");
    raw = rows?.[0]?.now;
  }
  const now = raw instanceof Date ? raw : new Date(String(raw));
  if (Number.isNaN(now.getTime())) {
    throw new Error(`job-runs: couldn't read the database clock (${client})`);
  }
  return new Date(Math.floor(now.getTime()));
};
