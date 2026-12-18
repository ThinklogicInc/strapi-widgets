/**
 * Test-app route for compat/smoke.mjs: what job-runs recorded for `compat-tick`. Public only in
 * this throwaway app, which listens on 127.0.0.1 during a compat leg.
 */
export default {
  routes: [
    {
      method: 'GET',
      path: '/compat-check/job-runs',
      handler: 'compat-check.jobRuns',
      config: { auth: false },
    },
    {
      method: 'POST',
      path: '/compat-check/job-runs/logs',
      handler: 'compat-check.logs',
      config: { auth: false },
    },
    {
      method: 'POST',
      path: '/compat-check/job-runs/lock-pair',
      handler: 'compat-check.lockPair',
      config: { auth: false },
    },
  ],
};
