/**
 * Copied over apps/compat-app's config/server.ts by the compat runner for job-runs' legs. The same
 * as the base app, plus Strapi cron enabled (its default is off), so the scheduled job in
 * src/index.ts runs and compat/smoke.mjs can see its runs. Loosely typed: built on every Strapi
 * version in compat.json.
 */
// biome-ignore lint/suspicious/noExplicitAny: version-agnostic config (see above)
const config = ({ env }: { env: any }) => {
  const keys: string[] | undefined = env.array('APP_KEYS');
  if (!keys || keys.length === 0) {
    throw new Error('APP_KEYS is missing (the compat runner sets it)');
  }
  return {
    host: env('HOST', '127.0.0.1'),
    port: env.int('PORT', 1337),
    app: { keys },
    // Off only for the screenshot script's cron-off leg (JOB_RUNS_DEMO_CRON=off, the "Cron is
    // disabled" banner); every other leg needs it on.
    cron: { enabled: process.env.JOB_RUNS_DEMO_CRON !== 'off' },
  };
};

export default config;
