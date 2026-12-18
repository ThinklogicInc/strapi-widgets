import type { Core } from '@strapi/strapi';
import type { RetentionRule, Run, RunStore } from '@thinklogicinc/job-runs-provider-kit';

import { RUN_TABLE, RUN_UID } from '../../constants';
import { databaseNow } from './clock';
import { chunks, decodeCursor, encodeCursor, isRunCursor, rowToRun } from './rows';

const DAY_MS = 86_400_000;
const NEWEST_FIRST = [{ startedAt: 'desc' }, { runId: 'desc' }];
const BATCH = 500;

/**
 * The built-in run store (spec §4): `plugin::job-runs.run` through `strapi.db.query`. Times the
 * contract says come from the store's clock use the database's clock (`databaseNow`).
 */
export const createStrapiDbRunStore = (strapi: Core.Strapi): RunStore => {
  const runs = () => strapi.db.query(RUN_UID);

  const deleteRuns = async (runIds: string[]) => {
    for (const batch of chunks(runIds)) {
      await runs().deleteMany({ where: { runId: { $in: batch } } });
    }
  };

  /** runIds of a job's finished runs that break one rule, newest first, without loading rows. */
  const pruneJob = async (jobName: string, rule: RetentionRule, now: Date) => {
    const deleted: string[] = [];
    const finished = { jobName, status: { $ne: 'running' } };
    if (rule.days !== undefined) {
      const cutoff = new Date(now.getTime() - rule.days * DAY_MS);
      for (;;) {
        const old = await runs().findMany({
          select: ['runId'],
          where: { ...finished, startedAt: { $lt: cutoff } },
          limit: BATCH,
        });
        if (old.length === 0) break;
        const ids = old.map((row: { runId: string }) => row.runId);
        await deleteRuns(ids);
        deleted.push(...ids);
      }
    }
    if (rule.maxRuns !== undefined) {
      for (;;) {
        const extra = await runs().findMany({
          select: ['runId'],
          where: finished,
          orderBy: NEWEST_FIRST,
          offset: rule.maxRuns,
          limit: BATCH,
        });
        if (extra.length === 0) break;
        const ids = extra.map((row: { runId: string }) => row.runId);
        await deleteRuns(ids);
        deleted.push(...ids);
      }
    }
    return deleted;
  };

  return {
    capabilities: {
      // A SQLite file belongs to one app instance; the other databases are shared.
      scope: strapi.db.dialect.client === 'sqlite' ? 'instance' : 'shared',
      nativeTtl: false,
    },

    async create(run) {
      const now = await databaseNow(strapi);
      await runs().create({ data: { ...run, startedAt: now, heartbeatAt: now } });
    },

    async update(runId, patch) {
      if (Object.keys(patch).length > 0) {
        await runs().updateMany({ where: { runId }, data: patch });
      }
    },

    async heartbeat(runId) {
      await runs().updateMany({
        where: { runId },
        data: { heartbeatAt: await databaseNow(strapi) },
      });
    },

    async get(runId) {
      const row = await runs().findOne({ where: { runId } });
      return row ? rowToRun(row) : null;
    },

    async list({ jobName, status, cursor, limit }) {
      const after = decodeCursor(cursor, isRunCursor);
      const where: Record<string, unknown> = { jobName, ...(status ? { status } : {}) };
      if (after) {
        const at = new Date(after.t);
        where.$or = [{ startedAt: { $lt: at } }, { startedAt: at, runId: { $lt: after.id } }];
      }
      const rows = await runs().findMany({ where, orderBy: NEWEST_FIRST, limit: limit + 1 });
      const items: Run[] = rows.slice(0, limit).map(rowToRun);
      const last = items[items.length - 1];
      return {
        items,
        nextCursor:
          rows.length > limit && last
            ? encodeCursor({ t: last.startedAt.getTime(), id: last.runId })
            : null,
      };
    },

    async latestByJob(jobNames) {
      const latest = new Map<string, Run>();
      for (const jobName of new Set(jobNames)) {
        const row = await runs().findOne({ where: { jobName }, orderBy: NEWEST_FIRST });
        if (row) {
          latest.set(jobName, rowToRun(row));
        }
      }
      return latest;
    },

    async findStale(thresholdMs) {
      const cutoff = new Date((await databaseNow(strapi)).getTime() - thresholdMs);
      const rows = await runs().findMany({
        where: { status: 'running', heartbeatAt: { $lt: cutoff } },
        orderBy: [{ heartbeatAt: 'asc' }],
      });
      return rows.map(rowToRun);
    },

    async prune(policy) {
      const now = await databaseNow(strapi);
      // One read of the distinct job names; the query engine has no DISTINCT.
      const jobs: Array<{ job_name: string }> = await strapi.db
        .connection(RUN_TABLE)
        .distinct('job_name');
      const deletedRunIds: string[] = [];
      for (const { job_name: jobName } of jobs) {
        const rule = policy.perJob[jobName] ?? policy.defaults;
        deletedRunIds.push(...(await pruneJob(jobName, rule, now)));
      }
      return { deletedRunIds };
    },

    async healthCheck() {
      try {
        await databaseNow(strapi);
        return { ok: true };
      } catch (error) {
        return { ok: false, detail: error instanceof Error ? error.message : String(error) };
      }
    },
  };
};
