/**
 * Copied over apps/compat-app's config/plugins.ts by the compat runner for job-runs' legs.
 * `lock: auto` gives `postgres-advisory` on the Postgres leg and `none` on SQLite. Session mode on
 * purpose: it's the mode that uses Knex's connection internals (server/src/adapters), so a Strapi
 * or Knex upgrade that breaks them fails a leg. Transaction mode, the default, uses only public
 * Knex APIs; the sandbox tests cover it. A short keep-alive keeps the leg quick.
 *
 * MongoDB legs (`"mongodb": true` in compat.json, the runner's --mongodb, with the provider
 * installed through `"extraPackages"`): the runner sets COMPAT_MONGODB_URI, and the log store moves to
 * the MongoDB provider, the way an adopter configures it. Runs stay in the Strapi database.
 *
 * Demo mode (`JOB_RUNS_DEMO=true`: the screenshot script in screenshots/, never a normal leg): the
 * default lock mode (transaction, so the settings page shows its connection limit), a fast
 * heartbeat and short graces so abandoned and "didn't stop after timeout" runs show within
 * seconds, and two extra sensitive keys so the settings page lists some.
 */
import os from 'node:os';

if (process.env.JOB_RUNS_DEMO === 'true') {
  // Demo mode only: a made-up host name instead of the developer's machine name, which the plugin
  // records as each run's instance and shows on the settings page. The screenshots may become
  // public (README, Marketplace). Done here because config is loaded before any plugin code runs.
  Object.defineProperty(os, 'hostname', { value: () => 'demo-host-a', configurable: true });
}

const demo = {
  lock: { provider: 'auto' },
  heartbeatIntervalMs: 2000,
  abandoned: { afterIntervals: 2 },
  timeoutGraceMs: 2000,
  shutdownGraceMs: 3000,
  redactKeys: ['iban', 'vatNumber'],
};

const mongodbUri = process.env.COMPAT_MONGODB_URI;
const mongoLogStore = mongodbUri
  ? {
      logStore: {
        provider: '@thinklogicinc/strapi-provider-job-runs-logs-mongodb',
        providerOptions: { uri: mongodbUri, database: 'compat_job_runs' },
      },
    }
  : {};

export default () => ({
  'job-runs': {
    config:
      process.env.JOB_RUNS_DEMO === 'true'
        ? demo
        : {
            lock: { provider: 'auto', providerOptions: { mode: 'session', keepAliveMs: 2000 } },
            ...mongoLogStore,
          },
  },
});
