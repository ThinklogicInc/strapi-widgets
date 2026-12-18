import type { Core } from '@strapi/strapi';

import * as validate from '../api/validate';
import { PLUGIN_ID } from '../constants';
import type { JobRegistry, JobRunner, StartResult } from '../jobs/types';
import { RunNotStartedError } from '../runtime/errors';
import { MAINTENANCE_JOB } from '../services/maintenance';
import { type Ctx, handle } from './handle';

const MESSAGES: Record<string, (job: string) => string> = {
  running: (job) => `${job} is already running on this instance`,
  locked: (job) => `${job} is running on another instance (it's a singleton job)`,
  'lock-capacity': () =>
    'Too many singleton jobs are running right now (the lock limit is reached)',
  'lock-failed': (job) => `${job} didn't start: its lock couldn't be taken`,
  'shutting-down': (job) => `${job} didn't start: Strapi is shutting down`,
};

/** Strapi's error shape, with the reason the admin pages pick their message by (v0.4.1). */
const refuse = (ctx: Ctx, status: 409 | 503, job: string, reason: string, runId?: string) => {
  ctx.status = status;
  ctx.body = {
    data: null,
    error: {
      status,
      name: status === 409 ? 'ConflictError' : 'ServiceUnavailableError',
      message: (MESSAGES[reason] ?? (() => reason))(job),
      details: runId ? { reason, runId } : { reason },
    },
  };
};

/**
 * `POST /jobs/:name/trigger` and `POST /maintenance/run` (spec §11; `trigger`). The run starts with
 * trigger `manual` and the admin's ID in `triggeredBy`; the response comes once the run is
 * recorded, without waiting for the job.
 */
const actions = ({ strapi }: { strapi: Core.Strapi }) => {
  const runner = () => strapi.plugin(PLUGIN_ID).service('runner') as JobRunner;

  const start = async (ctx: Ctx, job: string) => {
    const triggeredBy = typeof ctx.state.user?.id === 'number' ? ctx.state.user.id : null;
    let result: StartResult;
    try {
      result = await runner().start(job, { trigger: 'manual', triggeredBy });
    } catch (error) {
      if (error instanceof RunNotStartedError) return refuse(ctx, 503, job, error.reason);
      throw error;
    }
    if (!result.ran) return refuse(ctx, 409, job, result.reason, result.runId);
    strapi.log.info(
      `[job-runs] ${job} ${result.runId}: started from the admin by user ${triggeredBy ?? 'unknown'}`
    );
    ctx.status = 202;
    ctx.body = { data: { runId: result.runId } };
  };

  return {
    trigger: handle(strapi, async (ctx: Ctx) => {
      validate.onlyQuery(ctx.query, []);
      const name = validate.jobName(ctx.params.name);
      if (!(strapi.plugin(PLUGIN_ID).service('registry') as JobRegistry).get(name)) {
        return ctx.notFound(`There's no job named "${name}" on this instance`);
      }
      await start(ctx, name);
    }),

    maintenance: handle(strapi, async (ctx: Ctx) => {
      validate.onlyQuery(ctx.query, []);
      await start(ctx, MAINTENANCE_JOB);
    }),
  };
};

export default actions;
