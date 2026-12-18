/**
 * Replaces apps/compat-app's src/index.ts for job-runs' compatibility legs (and the weekly
 * latest-5 canary). Besides seeding the admin like the base app, it exercises the parts of Strapi
 * job-runs depends on that could change under us (spike S8, spec §4, §9, §19.2):
 *   - registers `compat-tick`, scheduled every second on Strapi cron; every second run fails
 *   - records the run events it receives on strapi.eventHub
 *   - registers `compat-singleton` (singleton, overlap "allow"), which the check route starts
 *     twice at once: one run on Postgres (postgres-advisory), both on SQLite (none)
 *   - registers `compat-logs`, which logs one line each through ctx.log, strapi.log (captured by
 *     the plugin's winston transport) and captureLog; the check route runs it (spec §8)
 * src/api/compat-check exposes what happened to compat/smoke.mjs. Test app only: never a pattern
 * for real apps. Loosely typed on purpose: built on every Strapi version in compat.json.
 *
 * Demo mode (`JOB_RUNS_DEMO=true`, for plugins/job-runs/screenshots only) registers the made-up
 * jobs of src/demo.ts instead of the compat jobs, and seeds a few runs (see demo.ts).
 */
import { captureLog } from '@thinklogicinc/strapi-plugin-job-runs/strapi-server';

import { registerDemoJobs, seedDemoRuns } from './demo';

const DEMO = process.env.JOB_RUNS_DEMO === 'true';

const EVENTS_KEY = Symbol.for('compat-app.job-runs.events');

// biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
const seedAdmin = async (strapi: any) => {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (process.env.COMPAT_SEED !== 'true' || !email || !password) {
    return;
  }
  const users = strapi.service('admin::user');
  if (await users.exists()) {
    return;
  }
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  await users.create({
    email,
    firstname: 'Compat',
    lastname: 'Admin',
    password,
    isActive: true,
    roles: [superAdmin.id],
  });
  strapi.log.info(`[compat-app] created seed admin ${email}`);
};

export default {
  // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
  register({ strapi }: { strapi: any }) {
    if (DEMO) {
      registerDemoJobs(strapi);
      return;
    }
    let ticks = 0;
    // Registered before bootstrap: the plugin checks the schedule now and schedules it in its
    // own bootstrap (spec §9).
    strapi
      .plugin('job-runs')
      .service('registry')
      .register({
        name: 'compat-tick',
        schedule: '* * * * * *',
        // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
        async run(ctx: any) {
          ticks += 1;
          ctx.setData({ tick: ticks });
          if (ticks % 2 === 0) throw new Error('every second tick fails on purpose');
        },
      });
    strapi
      .plugin('job-runs')
      .service('registry')
      .register({
        name: 'compat-logs',
        // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
        async run(ctx: any) {
          ctx.log.info('compat line from ctx.log');
          strapi.log.info('compat line from strapi.log', { apiKey: 'not-a-real-key' });
          captureLog('warn', 'compat line from captureLog');
        },
      });
    strapi
      .plugin('job-runs')
      .service('registry')
      .register({
        name: 'compat-singleton',
        singleton: true,
        overlap: 'allow', // so a second start reaches the lock (spec §6)
        async run() {
          await new Promise((resolve) => setTimeout(resolve, 300));
        },
      });
    // Manual only, about 8 s with a line a second: the admin's "Run now" and the run page's
    // auto-refresh (v0.8.0) are watched on it in the browser tests.
    strapi
      .plugin('job-runs')
      .service('registry')
      .register({
        name: 'compat-slow',
        // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
        async run(ctx: any) {
          for (let step = 1; step <= 8; step += 1) {
            ctx.log.info(`compat-slow step ${step}`);
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
        },
      });
  },

  // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
  async bootstrap({ strapi }: { strapi: any }) {
    // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
    const events: any[] = [];
    (globalThis as Record<symbol, unknown>)[EVENTS_KEY] = events;
    for (const type of ['job-runs.run.succeeded', 'job-runs.run.failed']) {
      // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
      strapi.eventHub.on(type, (event: any) => {
        events.push(event);
      });
    }
    await seedAdmin(strapi);
    if (DEMO) {
      await seedDemoRuns(strapi);
      // The two triggers an admin can't use: "At startup" and "From code".
      const runner = strapi.plugin('job-runs').service('runner');
      await runner.start('refresh-search-index', { trigger: 'boot' });
      await runner.start('cleanup-temp', { trigger: 'api' });
    }
  },
};
