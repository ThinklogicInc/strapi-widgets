/**
 * Reports `compat-tick`'s run records (read through strapi.db.query, like an adopter would), the
 * run events received on strapi.eventHub (src/index.ts) and the cron task names. Loosely typed:
 * built on every Strapi version in compat.json. `lockPair` starts `compat-singleton` twice at
 * once and reports what the lock allowed (spec §7).
 */
const EVENTS_KEY = Symbol.for('compat-app.job-runs.events');

// biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
export default ({ strapi }: { strapi: any }) => ({
  // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
  async jobRuns(ctx: any) {
    const runs = await strapi.db.query('plugin::job-runs.run').findMany({
      where: { jobName: 'compat-tick' },
      orderBy: { startedAt: 'asc' },
      limit: 50,
    });
    // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
    const events = ((globalThis as Record<symbol, unknown>)[EVENTS_KEY] ?? []) as any[];
    ctx.body = {
      // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
      runs: runs.map((run: any) => ({
        runId: run.runId,
        status: run.status,
        trigger: run.trigger,
        data: run.data,
        error: run.error,
      })),
      events: events.map((event) => ({
        specversion: event.specversion,
        type: event.type,
        subject: event.subject,
        runId: event.data?.runId,
      })),
      cronTasks: strapi.cron.jobs.map((job: { name: string | null }) => job.name),
    };
  },

  // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
  async logs(ctx: any) {
    const result = await strapi
      .plugin('job-runs')
      .service('runner')
      .run('compat-logs', { trigger: 'api' });
    // Through the plugin's log store, not the SQL table: with COMPAT_MONGODB_URI the lines are in
    // MongoDB, and the store is what the admin API reads too.
    const page = await strapi
      .plugin('job-runs')
      .service('stores')
      .logStore()
      .query({ runId: result.runId, limit: 100 });
    const lines = page.items;
    // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
    ctx.body = lines.map((line: any) => ({
      seq: line.seq,
      level: line.level,
      source: line.source,
      message: line.message,
      context: line.context,
    }));
  },

  // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
  async lockPair(ctx: any) {
    const runner = strapi.plugin('job-runs').service('runner');
    const started = await Promise.all([
      runner.start('compat-singleton', { trigger: 'api' }),
      runner.start('compat-singleton', { trigger: 'api' }),
    ]);
    // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
    const outcomes = await Promise.all(started.map((s: any) => (s.ran ? s.done : null)));
    ctx.body = {
      client: strapi.db.dialect.client,
      lock: strapi.plugin('job-runs').service('lock').name(),
      // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
      results: started.map((s: any, i: number) =>
        s.ran ? { ran: true, status: outcomes[i]?.status } : { ran: false, reason: s.reason }
      ),
    };
  },
});
