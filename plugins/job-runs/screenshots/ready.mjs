/**
 * The compat runner's check script for the screenshot legs (`--smoke`, see playwright.config.mjs):
 * the app is up in demo mode, the admin signs in, and the admin API lists the demo jobs and none
 * of the compat ones. The full smoke test (compat/smoke.mjs) needs the compat jobs, which demo mode
 * replaces; normal legs still run it. Exits non-zero when a check fails.
 */
const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:1337').replace(/\/$/, '');

const fail = (message) => {
  console.log(`FAIL  ${message}`);
  process.exit(1);
};

const login = await fetch(`${BASE_URL}/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: process.env.SEED_ADMIN_EMAIL,
    password: process.env.SEED_ADMIN_PASSWORD,
  }),
  signal: AbortSignal.timeout(30_000),
});
const token = (await login.json().catch(() => null))?.data?.token;
if (login.status !== 200 || !token) fail(`the seed admin logs in (status ${login.status})`);
console.log('PASS  the seed admin logs in');

const response = await fetch(`${BASE_URL}/job-runs/jobs`, {
  headers: { Authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(30_000),
});
const names = ((await response.json().catch(() => null))?.data?.jobs ?? []).map((job) => job.name);
if (!names.includes('nightly-report') || !names.includes('reindex-media')) {
  fail(`the demo jobs are registered (JOB_RUNS_DEMO=true?): ${names.join(', ')}`);
}
if (names.some((name) => name.startsWith('compat-'))) fail('no compat jobs in demo mode');
console.log(`PASS  demo mode: ${names.length} jobs`);
