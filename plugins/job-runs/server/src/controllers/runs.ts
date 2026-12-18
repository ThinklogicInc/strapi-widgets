import type { Core } from '@strapi/strapi';

import { apiContext } from '../api/context';
import { presentRunDetail } from '../api/present';
import * as validate from '../api/validate';
import { type Ctx, handle } from './handle';

const iso = (value: Date) => value.toISOString();

/** `GET /runs/:runId`, `GET /runs/:runId/logs` (spec §11; `read`). */
const runs = ({ strapi }: { strapi: Core.Strapi }) => ({
  /** One run, with its data, derived flags, the triggering admin's name and its log count. */
  findOne: handle(strapi, async (ctx: Ctx) => {
    validate.onlyQuery(ctx.query, []);
    const runId = validate.runId(ctx.params.runId);
    const api = apiContext(strapi);
    const run = await api.ask('run store', () => api.runStore().get(runId));
    if (!run) return ctx.notFound(`There's no run ${runId}`);
    const logStore = api.logStore();
    const [now, names, logCount] = await Promise.all([
      api.now(),
      api.names([run]),
      logStore.count
        ? api.ask('log store', () => logStore.count?.(runId) ?? Promise.resolve(0))
        : null,
    ]);
    ctx.body = {
      data: presentRunDetail(
        run,
        api.flags(run, now),
        names.get(run.triggeredBy ?? -1) ?? null,
        logCount
      ),
    };
  }),

  /** A run's log lines in `seq` order, filtered by level and source, with cursor paging. */
  logs: handle(strapi, async (ctx: Ctx) => {
    validate.onlyQuery(ctx.query, ['level', 'source', 'cursor', 'limit']);
    const runId = validate.runId(ctx.params.runId);
    const levels = validate.levels(ctx.query.level);
    const sources = validate.sources(ctx.query.source);
    const cursor = validate.cursor(ctx.query.cursor);
    const limit = validate.limit(ctx.query.limit);
    const api = apiContext(strapi);
    const page = await api.ask('log store', () =>
      api.logStore().query({ runId, levels, sources, cursor, limit })
    );
    ctx.body = {
      data: page.items.map((line) => ({ ...line, timestamp: iso(line.timestamp) })),
      meta: { nextCursor: page.nextCursor },
    };
  }),
});

export default runs;
