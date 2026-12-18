import type { Core } from '@strapi/strapi';

import { apiContext } from '../api/context';
import { presentJob, presentRun } from '../api/present';
import * as validate from '../api/validate';
import { type Ctx, handle } from './handle';

/** `GET /jobs`, `GET /jobs/:name`, `GET /jobs/:name/runs` (spec §11; `read`). */
const jobs = ({ strapi }: { strapi: Core.Strapi }) => {
  const known = (api: ReturnType<typeof apiContext>, value: unknown) => {
    const name = validate.jobName(value);
    const job = api.registry.get(name);
    return { name, job };
  };

  return {
    /** Every registered job with its latest run, and "this instance" for the banners. */
    find: handle(strapi, async (ctx: Ctx) => {
      validate.onlyQuery(ctx.query, []);
      const api = apiContext(strapi);
      const definitions = api.registry.list();
      const latest = await api.ask('run store', () =>
        api.runStore().latestByJob(definitions.map((job) => job.name))
      );
      const runs = [...latest.values()];
      const [now, names] = await Promise.all([api.now(), api.names(runs)]);
      ctx.body = {
        data: {
          jobs: definitions
            .map((job) => {
              const last = latest.get(job.name);
              return {
                ...presentJob(job),
                lastRun: last
                  ? presentRun(
                      last,
                      api.flags(last, now),
                      names.get(last.triggeredBy ?? -1) ?? null
                    )
                  : null,
              };
            })
            .sort((a, b) => a.name.localeCompare(b.name)),
          instance: api.instance(),
        },
      };
    }),

    findOne: handle(strapi, async (ctx: Ctx) => {
      validate.onlyQuery(ctx.query, []);
      const api = apiContext(strapi);
      const { name, job } = known(api, ctx.params.name);
      if (!job) return ctx.notFound(`There's no job named "${name}" on this instance`);
      ctx.body = { data: { ...presentJob(job), instance: api.instance() } };
    }),

    /** A job's runs, newest first, with cursor paging. */
    runs: handle(strapi, async (ctx: Ctx) => {
      validate.onlyQuery(ctx.query, ['status', 'cursor', 'limit']);
      const api = apiContext(strapi);
      const { name, job } = known(api, ctx.params.name);
      const status = validate.status(ctx.query.status);
      const cursor = validate.cursor(ctx.query.cursor);
      const limit = validate.limit(ctx.query.limit);
      if (!job) return ctx.notFound(`There's no job named "${name}" on this instance`);
      const page = await api.ask('run store', () =>
        api.runStore().list({ jobName: name, status, cursor, limit })
      );
      const [now, names] = await Promise.all([api.now(), api.names(page.items)]);
      ctx.body = {
        data: page.items.map((run) =>
          presentRun(run, api.flags(run, now), names.get(run.triggeredBy ?? -1) ?? null)
        ),
        meta: { nextCursor: page.nextCursor },
      };
    }),
  };
};

export default jobs;
