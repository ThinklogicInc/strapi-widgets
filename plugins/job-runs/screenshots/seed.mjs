/**
 * Playwright global setup for the screenshots (see playwright.config.mjs), through the admin API
 * only, on the compat runner's throwaway app in demo mode:
 *   1. signs in as the seed admin and renames it to a made-up name ("Manual, by Alex Morgan")
 *   2. creates a "Job viewer" role with only `plugin::job-runs.read`, and a made-up user with it,
 *      whose password is random and held only in this process's environment for the tests
 *   3. starts the demo jobs as the admin ("Run now") and waits until each has finished, the
 *      job that ignores its timeout is flagged, and the seeded run from another instance counts
 *      as abandoned
 * The run IDs go to the tests in DEMO_RUNS (JSON). Refuses to run outside demo mode.
 */
import { randomBytes } from 'node:crypto';

const TIMEOUT_MS = 30_000;
export const SIGNED_IN = { firstname: 'Alex', lastname: 'Morgan' };
export const READER = { firstname: 'Jordan', lastname: 'Lee', email: 'jordan.lee@example.com' };

const client = (base, token) => async (method, path, body) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    // The status and the path only: a body could echo what was sent.
    throw new Error(`${method} ${path} failed with ${response.status}`);
  }
  return text ? JSON.parse(text) : null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls a run until `done(run)` is true. */
const waitForRun = async (call, runId, done, what) => {
  const until = Date.now() + 60_000;
  for (;;) {
    const run = (await call('GET', `/job-runs/runs/${runId}`))?.data;
    if (run && done(run)) return run;
    if (Date.now() > until) throw new Error(`run ${runId} never ${what}`);
    await sleep(500);
  }
};

export default async function seed() {
  const base = (process.env.BASE_URL ?? 'http://127.0.0.1:1337').replace(/\/$/, '');
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are needed (the runner sets them)');
  }
  const login = await client(base)('POST', '/admin/login', { email, password });
  const admin = client(base, login?.data?.token);

  const jobs = (await admin('GET', '/job-runs/jobs'))?.data?.jobs ?? [];
  if (!jobs.some((job) => job.name === 'nightly-report')) {
    throw new Error('the demo jobs are missing: run the leg with JOB_RUNS_DEMO=true');
  }

  await admin('PUT', '/admin/users/me', { ...SIGNED_IN, email });

  const role = await admin('POST', '/admin/roles', {
    name: 'Job viewer',
    description: 'Can see job runs, not start them',
  });
  const roleId = role?.data?.id;
  await admin('PUT', `/admin/roles/${roleId}/permissions`, {
    permissions: [
      { action: 'plugin::job-runs.read', subject: null, conditions: [], properties: {} },
    ],
  });
  const created = await admin('POST', '/admin/users', {
    firstname: READER.firstname,
    lastname: READER.lastname,
    email: READER.email,
    roles: [roleId],
  });
  // Meets Strapi's password rules; only ever held in memory and in the test workers' environment.
  const readerPassword = `Demo-${randomBytes(12).toString('base64url')}-a1A`;
  await client(base)('POST', '/admin/register', {
    registrationToken: created?.data?.registrationToken,
    userInfo: { firstname: READER.firstname, lastname: READER.lastname, password: readerPassword },
  });
  process.env.DEMO_READER_EMAIL = READER.email;
  process.env.DEMO_READER_PASSWORD = readerPassword;

  const start = async (name) =>
    (await admin('POST', `/job-runs/jobs/${encodeURIComponent(name)}/trigger`))?.data?.runId;
  const runs = {};
  for (const name of [
    'import-feed',
    'sync-inventory',
    'export-orders',
    'cleanup-temp',
    'nightly-report',
  ]) {
    runs[name] = await start(name);
    await waitForRun(admin, runs[name], (run) => run.status !== 'running', 'finished');
  }
  runs['reindex-media'] = await start('reindex-media');
  await waitForRun(admin, runs['reindex-media'], (run) => run.overdueAfterTimeout, 'went overdue');

  const history = (await admin('GET', '/job-runs/jobs/nightly-report/runs?limit=20'))?.data ?? [];
  const find = (test) => history.find(test)?.runId;
  runs.abandoned = find((run) => run.status === 'running');
  runs.interrupted = find((run) => run.status === 'interrupted');
  runs.lockLost = find((run) => run.error?.name === 'LockLostError');
  await waitForRun(admin, runs.abandoned, (run) => run.abandoned, 'counted as abandoned');

  process.env.DEMO_RUNS = JSON.stringify(runs);
}
