/**
 * Smoke test for job-runs in a running Strapi (started by the compat runner:
 * `pnpm compat plugins/job-runs --strapi <version>`). Same interface as the other plugins:
 *   BASE_URL, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, EXPECT_STRAPI_VERSION (optional)
 * Checks that the plugin loads (its permissions, no public routes; spec §11), and, through the
 * compat/app overlay, that a job scheduled on Strapi cron runs every second, its runs are saved in
 * the plugin's raw-model table, and its CloudEvents reach strapi.eventHub (spec §4, §9, §19.2).
 * It runs a job that logs through ctx.log, strapi.log and captureLog, and checks each line is
 * saved once with the run (the winston transport is a Strapi internal; spec §8). It also starts a
 * singleton job twice at once: on Postgres exactly one runs (postgres-advisory,
 * session mode: Knex's connection internals), on SQLite both run (none) (spec §7). These are the
 * Strapi internals the weekly latest-5 canary watches. Exits non-zero when a check fails.
 */
const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:1337').replace(/\/$/, '');
const EXPECTED = process.env.EXPECT_STRAPI_VERSION;
let failures = 0;

const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  -> ${detail}`}`);
  if (!ok) {
    failures += 1;
  }
  return ok;
};

const call = async (method, path, { token, body } = {}) => {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  return { status: response.status, json, text };
};

const login = await call('POST', '/admin/login', {
  body: { email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD },
});
const token = login.json?.data?.token ?? login.json?.data?.accessToken;
if (!check('the seed admin logs in', login.status === 200 && token, `status ${login.status}`)) {
  process.exit(1);
}

const info = await call('GET', '/admin/information', { token });
const version = info.json?.data?.strapiVersion;
if (EXPECTED) {
  check(`running Strapi is ${EXPECTED}`, version === EXPECTED, `got ${version}`);
}

const admin = await call('GET', '/admin');
check('the admin panel is served', admin.status === 200, `status ${admin.status}`);

const permissions = await call('GET', '/admin/permissions', { token });
for (const action of ['plugin::job-runs.read', 'plugin::job-runs.trigger']) {
  check(
    `the ${action} permission is registered`,
    permissions.status === 200 && permissions.text.includes(`"${action}"`),
    `status ${permissions.status}`
  );
}

const publicRoute = await call('GET', '/api/job-runs');
check(
  'there is no public (Content API) route',
  publicRoute.status === 404,
  `status ${publicRoute.status}`
);

// The admin API (spec §11, v0.6.0): admin routes behind Strapi's admin authentication and the
// plugin's permissions, which a Strapi upgrade could change.
const anonymous = await call('GET', '/job-runs/jobs');
check(
  'the admin API refuses a request without an admin session',
  anonymous.status === 401,
  `status ${anonymous.status}`
);
const jobsList = await call('GET', '/job-runs/jobs', { token });
check(
  'the admin API lists the jobs for an admin',
  jobsList.status === 200 &&
    (jobsList.json?.data?.jobs ?? []).some((job) => job.name === 'compat-tick'),
  `status ${jobsList.status}`
);
check(
  'the admin API reports cron as on for this instance',
  jobsList.json?.data?.instance?.cronEnabled === true,
  JSON.stringify(jobsList.json?.data?.instance)
);
const settingsPage = await call('GET', '/job-runs/settings', { token });
check(
  'the admin settings never include provider options',
  settingsPage.status === 200 && !settingsPage.text.includes('providerOptions'),
  `status ${settingsPage.status}`
);
// MongoDB legs (COMPAT_MONGODB_URI): the log store is the MongoDB provider, healthy, and its
// connection string (with its password) never reaches the admin API.
if (process.env.COMPAT_MONGODB_URI) {
  const logStore = settingsPage.json?.data?.stores?.log;
  check(
    'the log store is the MongoDB provider, and healthy',
    logStore?.provider === '@thinklogicinc/strapi-provider-job-runs-logs-mongodb' &&
      logStore?.health?.ok === true,
    JSON.stringify({ provider: logStore?.provider, health: logStore?.health })
  );
  check(
    "the MongoDB connection string isn't in the settings",
    !settingsPage.text.includes(process.env.COMPAT_MONGODB_URI) &&
      !settingsPage.text.includes('mongodb://'),
    'found in GET /settings'
  );
}

// The overlay's compat-tick job runs every second; every second run fails on purpose.
let report = null;
const deadline = Date.now() + 20_000;
while (Date.now() < deadline) {
  const res = await call('GET', '/api/compat-check/job-runs');
  report = res.json;
  const finished = (report?.runs ?? []).filter((run) => run.status !== 'running');
  if (finished.length >= 2 && (report?.events ?? []).length >= 2) break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}
const runs = report?.runs ?? [];
const events = report?.events ?? [];
check(
  'the scheduled job is a cron task named job-runs:compat-tick',
  (report?.cronTasks ?? []).includes('job-runs:compat-tick'),
  JSON.stringify(report?.cronTasks)
);
check(
  'scheduled runs are saved with trigger "schedule"',
  runs.length >= 2 && runs.every((run) => run.trigger === 'schedule'),
  `${runs.length} run(s)`
);
check(
  'a succeeded run is saved with its data',
  runs.some((run) => run.status === 'succeeded' && typeof run.data?.tick === 'number'),
  JSON.stringify(runs.slice(0, 3))
);
check(
  'a failed run is saved with its error',
  runs.some(
    (run) => run.status === 'failed' && run.error?.message === 'every second tick fails on purpose'
  ),
  JSON.stringify(runs.slice(0, 3))
);
check(
  'run events arrive on strapi.eventHub as CloudEvents',
  ['job-runs.run.succeeded', 'job-runs.run.failed'].every((type) =>
    events.some((e) => e.type === type && e.specversion === '1.0' && e.subject === 'compat-tick')
  ),
  JSON.stringify(events.slice(0, 3))
);

// Run logs (spec §8): one line from each source, saved once each, in order.
const logs = (await call('POST', '/api/compat-check/job-runs/logs')).json ?? [];
const bySource = (source) => logs.filter((line) => line.source === source);
check(
  'a ctx.log line is saved once, as source "job"',
  bySource('job').length === 1 && bySource('job')[0].message === 'compat line from ctx.log',
  JSON.stringify(logs)
);
check(
  'a strapi.log line written during the run is captured once, with sensitive metadata removed',
  bySource('strapi').filter((l) => l.message === 'compat line from strapi.log').length === 1 &&
    bySource('strapi').find((l) => l.message === 'compat line from strapi.log')?.context?.apiKey ===
      '[REDACTED]',
  JSON.stringify(logs)
);
check(
  'a captureLog line is saved as source "host-logger"',
  bySource('host-logger').length === 1 && bySource('host-logger')[0].level === 'warn',
  JSON.stringify(logs)
);
check(
  'log lines are numbered from 1 in order',
  logs.length > 0 && logs.every((line, i) => line.seq === i + 1),
  JSON.stringify(logs.map((l) => l.seq))
);

// Singleton jobs (spec §7): two simultaneous starts of compat-singleton.
const pair = (await call('POST', '/api/compat-check/job-runs/lock-pair')).json;
const ran = (pair?.results ?? []).filter((r) => r.ran);
const refused = (pair?.results ?? []).filter((r) => !r.ran);
if (pair?.client === 'postgres') {
  check(
    'lock: auto picks postgres-advisory on Postgres',
    pair.lock === 'postgres-advisory',
    pair?.lock
  );
  check(
    'of two simultaneous singleton runs, exactly one runs and the other is locked',
    ran.length === 1 && ran[0].status === 'succeeded' && refused[0]?.reason === 'locked',
    JSON.stringify(pair?.results)
  );
} else {
  check('lock: auto picks none without Postgres', pair?.lock === 'none', pair?.lock);
  check(
    'with the none lock, both singleton runs run',
    ran.length === 2 && ran.every((r) => r.status === 'succeeded'),
    JSON.stringify(pair?.results)
  );
}

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
