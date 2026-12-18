/**
 * Demo content for job-runs' screenshot script (plugins/job-runs/screenshots), used only in demo
 * mode (`JOB_RUNS_DEMO=true`; see src/index.ts and config/plugins.ts). Made-up jobs and runs that
 * show every state the admin has to draw: each status and trigger, the derived badges, a stack
 * trace, oversized data and context, dropped log lines, and each log source. Test app only:
 * never a pattern for real apps. Loosely typed, like the rest of the overlay.
 */
import { randomBytes } from 'node:crypto';

import { captureLog } from '@thinklogicinc/strapi-plugin-job-runs/strapi-server';

// biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see the overlay's src/index.ts)
type Strapi = any;
// biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
type Ctx = any;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits `ms`, or rejects with the signal's reason when the run is aborted (a well-behaved job). */
const sleepUnlessAborted = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/** A host name from another (made-up) instance, longer than 24 characters, for the seeded runs. */
export const OTHER_INSTANCE = 'demo-worker-7c9f5d8b6-qx4lp.internal';

/** The jobs; `weekly-digest` never runs, for "Never" and the "No runs yet" state. */
export const registerDemoJobs = (strapi: Strapi) => {
  const registry = strapi.plugin('job-runs').service('registry');

  registry.register({
    name: 'nightly-report',
    description: 'Builds the nightly sales report',
    schedule: '0 0 2 * * *',
    singleton: true,
    timeoutMs: 600_000,
    retention: { days: 90, maxRuns: 200 },
    async run(ctx: Ctx) {
      ctx.log.info('Fetching orders');
      ctx.log.debug('Query plan cached'); // below the saved level: not kept
      await sleep(400);
      strapi.log.info('Order service: 1,284 orders loaded');
      ctx.log.warn('3 orders missing a region', { orderIds: [1042, 1077, 1103] });
      await sleep(400);
      captureLog('info', 'Report uploaded to storage', { path: 'reports/2026-12-01.pdf' });
      ctx.setData({
        orders: 1284,
        regions: 7,
        totals: { net: 182_340.5, tax: 36_468.1, currency: 'EUR', byRegion: { north: 41_200 } },
      });
      ctx.setSummary('Report built: 1,284 orders in 7 regions');
    },
  });

  registry.register({
    name: 'import-feed',
    description: 'Imports the partner product feed',
    captureStack: true,
    async run(ctx: Ctx) {
      ctx.log.info('Downloading feed (2.4 MB)');
      await sleep(300);
      ctx.log.error('Line 214 has 11 columns, expected 12');
      const error = new Error('Line 214: expected 12 columns, found 11');
      error.name = 'FeedFormatError';
      throw error;
    },
  });

  registry.register({
    name: 'sync-inventory',
    description: 'Syncs stock levels from the warehouse',
    schedule: '0 */15 * * * *',
    timeoutMs: 1500,
    async run(ctx: Ctx) {
      ctx.log.info('Requesting stock levels');
      await sleepUnlessAborted(10_000, ctx.signal); // outlives its timeout, then stops
    },
  });

  registry.register({
    name: 'cleanup-temp',
    description: 'Removes temporary upload files',
    async run(ctx: Ctx) {
      ctx.skip('Nothing to clean up: the temp folder is empty');
    },
  });

  registry.register({
    name: 'weekly-digest',
    description: 'Emails the weekly activity digest',
    schedule: '0 0 6 * * 1',
    async run() {},
  });

  // Too much of everything: 1,050 lines against the 1,000-line limit (50 dropped, and "Load more"),
  // a context over 4 KB, and data over 16 KB.
  registry.register({
    name: 'export-orders',
    description: 'Exports orders to the accounting system',
    async run(ctx: Ctx) {
      ctx.log.info('Export started', { batch: 'demo', format: 'csv' });
      ctx.log.info('Order details', { notes: 'x'.repeat(5000) });
      for (let n = 1; n <= 1048; n += 1) {
        ctx.log.info(`Exported order ${10_000 + n}`);
      }
      ctx.setData({ orderIds: Array.from({ length: 3000 }, (_, n) => 10_000 + n) });
      ctx.setSummary('3,000 orders exported');
    },
  });

  registry.register({
    name: 'refresh-search-index',
    description: 'Refreshes the site search index',
    schedule: '0 * * * * *',
    async run(ctx: Ctx) {
      ctx.log.info('Indexing 312 pages');
      await sleep(1500);
      ctx.setSummary('312 pages indexed');
    },
  });

  // Ignores ctx.signal on purpose and keeps going long after its 2 s timeout: the "Didn't stop
  // after timeout" badge, and a run that is still in progress (auto-refresh). Stopped at shutdown.
  registry.register({
    name: 'reindex-media',
    description: 'Regenerates image thumbnails',
    timeoutMs: 2000,
    async run(ctx: Ctx) {
      for (let n = 1; n <= 600; n += 1) {
        ctx.log.info(`Thumbnail batch ${n} done`);
        await sleep(1000);
      }
    },
  });
};

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A ULID-shaped run ID (26 characters), like the plugin's. */
const ulid = () => {
  let time = Date.now();
  let head = '';
  for (let n = 0; n < 10; n += 1) {
    head = CROCKFORD[time % 32] + head;
    time = Math.floor(time / 32);
  }
  const tail = Array.from(randomBytes(16), (byte) => CROCKFORD[byte % 32]).join('');
  return head + tail;
};

/**
 * Runs from another, made-up instance, written through the plugin's own run and log stores (they
 * can't happen on demand in one process): one that stopped heartbeating (abandoned), one that lost
 * its lock, and one stopped by a shutdown (interrupted).
 */
export const seedDemoRuns = async (strapi: Strapi) => {
  const stores = strapi.plugin('job-runs').service('stores');
  const runs = stores.runStore();
  const logs = stores.logStore();
  const base = { jobName: 'nightly-report', trigger: 'schedule', triggeredBy: null };

  const interrupted = ulid();
  await runs.create({ ...base, runId: interrupted, status: 'running', instance: OTHER_INSTANCE });
  await runs.update(interrupted, {
    status: 'interrupted',
    finishedAt: new Date(),
    durationMs: 7300,
    error: {
      name: 'ShutdownError',
      message: 'job "nightly-report" was stopped because Strapi is shutting down',
    },
  });

  const lockLost = ulid();
  await runs.create({ ...base, runId: lockLost, status: 'running', instance: 'demo-host-b' });
  await runs.update(lockLost, {
    status: 'failed',
    finishedAt: new Date(),
    durationMs: 41_200,
    error: {
      name: 'LockLostError',
      message: 'job "nightly-report" lost its singleton lock while running',
    },
  });

  // Never heartbeats again: abandoned once the heartbeat is two intervals old (demo config).
  const abandoned = ulid();
  await runs.create({ ...base, runId: abandoned, status: 'running', instance: OTHER_INSTANCE });
  await logs.append([
    {
      runId: abandoned,
      seq: 1,
      timestamp: new Date(),
      level: 'info',
      message: 'Fetching orders',
      context: null,
      source: 'job',
    },
  ]);
  strapi.log.info('[compat-app] seeded the demo runs from another instance');
};
