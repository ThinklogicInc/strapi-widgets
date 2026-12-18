import type { Core } from '@strapi/strapi';
import type { LogEntry, LogStore } from '@thinklogicinc/job-runs-provider-kit';

import { LOG_ENTRY_UID } from '../../constants';
import { chunks, decodeCursor, encodeCursor, isLogCursor, rowToLogEntry } from './rows';

/** The built-in log store (spec §4): `plugin::job-runs.log-entry` through `strapi.db.query`. */
export const createStrapiDbLogStore = (strapi: Core.Strapi): LogStore => {
  const lines = () => strapi.db.query(LOG_ENTRY_UID);
  return {
    capabilities: {
      scope: strapi.db.dialect.client === 'sqlite' ? 'instance' : 'shared',
      nativeTtl: false,
    },

    async append(entries) {
      // One insert statement per batch, so a duplicate (runId, seq) rejects the whole batch.
      for (const batch of chunks(entries, 200)) {
        await lines().createMany({ data: batch });
      }
    },

    async query({ runId, levels, sources, cursor, limit }) {
      const after = decodeCursor(cursor, isLogCursor);
      const rows = await lines().findMany({
        where: {
          runId,
          ...(levels ? { level: { $in: levels } } : {}),
          ...(sources ? { source: { $in: sources } } : {}),
          ...(after ? { seq: { $gt: after.seq } } : {}),
        },
        orderBy: [{ seq: 'asc' }],
        limit: limit + 1,
      });
      const items: LogEntry[] = rows.slice(0, limit).map(rowToLogEntry);
      const last = items[items.length - 1];
      return {
        items,
        nextCursor: rows.length > limit && last ? encodeCursor({ seq: last.seq }) : null,
      };
    },

    async count(runId) {
      return lines().count({ where: { runId } });
    },

    async deleteByRunIds(runIds) {
      for (const batch of chunks(runIds)) {
        await lines().deleteMany({ where: { runId: { $in: batch } } });
      }
    },

    async pruneOlderThan(cutoff) {
      const result = await lines().deleteMany({ where: { timestamp: { $lt: cutoff } } });
      return Number(result?.count ?? 0);
    },

    // One row read from the log table: the database answers and the table is there (v0.8.1
    // review F-040-1: settings showed "Not reported"). The settings route adds the timeout and
    // removes option values from `detail`.
    async healthCheck() {
      try {
        await lines().findOne({ select: ['id'] });
        return { ok: true };
      } catch (error) {
        return { ok: false, detail: error instanceof Error ? error.message : String(error) };
      }
    },
  };
};
