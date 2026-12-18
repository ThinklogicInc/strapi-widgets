/**
 * Takes the screenshots on the demo app that seed.mjs prepares (see playwright.config.mjs): every
 * page, each run state, the action notifications, the empty, loading and error states, and the
 * pages as a user with `read` but not `trigger`. Each shot waits for what it's meant to show, so a
 * changed UI fails here instead of producing a wrong picture. Separate tests, so one failure
 * doesn't lose the rest; the admin and the reader each sign in once (Strapi rate-limits logins).
 *
 * A few states can't happen on demand on one instance and are drawn from a stubbed API answer
 * (`page.route`): the "locked", "lock-capacity" and "lock-failed" refusals, a store that isn't
 * answering, a failed request, a page still loading, and an app with no jobs. Their file names
 * end in `-stubbed`. Tooltips aren't captured (they don't open on a synthetic hover); their texts
 * are covered by the component tests.
 *
 * With JOB_RUNS_DEMO_CRON=off (the SQLite leg) it takes only the configuration banners, as
 * `cron-off-*`.
 */
import { join } from 'node:path';

import { test as base, expect } from '@playwright/test';

const PLUGIN = '/admin/plugins/job-runs';
const OUT = process.env.SCREENSHOTS_DIR;
const API = `${(process.env.BASE_URL ?? 'http://127.0.0.1:1337').replace(/\/$/, '')}/job-runs`;
const CRON_OFF = process.env.JOB_RUNS_DEMO_CRON === 'off';
const RUNS = JSON.parse(process.env.DEMO_RUNS ?? '{}');

/** Strapi's guided tour or "what's new" popups, when a version shows them. */
const dismissPopups = async (page) => {
  for (const name of [/skip/i, /close/i, /got it/i]) {
    const button = page.getByRole('dialog').getByRole('button', { name }).first();
    if (await button.isVisible().catch(() => false)) await button.click();
  }
};

const signIn = async (browser, email, password) => {
  const context = await browser.newContext({ baseURL: process.env.BASE_URL });
  const page = await context.newPage();
  await page.goto('/admin/auth/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Login' }).click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
  await dismissPopups(page);
  await page.close();
  return context;
};

const test = base.extend({
  admin: [
    async ({ browser }, use) => {
      const context = await signIn(
        browser,
        process.env.SEED_ADMIN_EMAIL,
        process.env.SEED_ADMIN_PASSWORD
      );
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  reader: [
    async ({ browser }, use) => {
      const context = await signIn(
        browser,
        process.env.DEMO_READER_EMAIL,
        process.env.DEMO_READER_PASSWORD
      );
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  page: async ({ admin }, use) => {
    const page = await admin.newPage();
    // Browser errors explain a page that never loads; printed, never a password.
    page.on('pageerror', (error) => console.log(`[browser] page error: ${error.message}`));
    await use(page);
    await page.close();
  },
});

test.skip(!OUT, 'SCREENSHOTS_DIR is needed (the compat runner sets it)');

/** The admin scrolls an inner container, not the page: the height of everything in it. */
const contentHeight = (page) =>
  page.evaluate(() => {
    let height = document.documentElement.scrollHeight;
    for (const element of document.querySelectorAll('*')) {
      const { overflowY } = getComputedStyle(element);
      if (/auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight) {
        const top = element.getBoundingClientRect().top;
        height = Math.max(height, Math.ceil(top + element.scrollHeight));
      }
    }
    return height;
  });

const VIEWPORT = { width: 1440, height: 900 };
/** The tallest full-page shot; longer pages are cut (a log of 100 lines). */
const MAX_HEIGHT = 4000;

/**
 * Saves `<name>.png`. `fullPage` grows the viewport to the content's height first (Playwright's
 * own fullPage option only sees the document, which doesn't scroll in the admin).
 */
const shoot = async (page, name, { fullPage = true, keepFocus = false } = {}) => {
  // No hover or focus rings in the picture unless the shot is about them.
  if (!keepFocus) {
    // The bottom-right corner is empty page; (0, 0) is on Strapi's menu, whose tooltip then stayed
    // in the picture after clicking a menu link.
    await page.mouse.move(VIEWPORT.width - 5, VIEWPORT.height - 5);
    await page.evaluate(
      () => document.activeElement instanceof HTMLElement && document.activeElement.blur()
    );
    await page
      .getByRole('tooltip')
      .first()
      .waitFor({ state: 'hidden', timeout: 2000 })
      .catch(() => {});
  }
  if (fullPage) {
    const height = Math.min(Math.max(await contentHeight(page), VIEWPORT.height), MAX_HEIGHT);
    await page.setViewportSize({ width: VIEWPORT.width, height });
    await page.waitForTimeout(300);
  }
  await page.screenshot({
    path: join(OUT, `${CRON_OFF ? 'cron-off-' : ''}${name}.png`),
    animations: 'disabled',
    caret: 'hide',
  });
  if (fullPage) await page.setViewportSize(VIEWPORT);
};

const heading = (page, name) => page.getByRole('heading', { level: 1, name });

/** A stubbed answer from the plugin's admin API, for a path (and query) matching `pattern`. */
const stub = (page, pattern, response) =>
  page.route(
    (url) => url.href.startsWith(API) && pattern.test(url.href.slice(API.length)),
    response
  );

const refusal = (status, reason) => (route) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({
      data: null,
      error: { status, name: 'Error', message: 'refused', details: { reason } },
    }),
  });

// --- The configuration banners (SQLite, cron off): UI-011, UI-012, UI-013 ---

test.describe('cron off, instance-only history, no lock', () => {
  test.skip(!CRON_OFF, 'the SQLite leg with JOB_RUNS_DEMO_CRON=off');

  test('every page with its banners', async ({ page }) => {
    await page.goto(PLUGIN);
    await expect(page.getByText(/Cron is disabled on this instance/)).toBeVisible();
    await expect(page.getByText(/History shown is for this instance only/)).toBeVisible();
    await expect(page.getByText(/Singleton jobs aren't protected/)).toBeVisible();
    await shoot(page, 'jobs-list');
    await page.getByRole('button', { name: 'Close' }).first().click();
    await shoot(page, 'jobs-list-banner-closed');

    await page.goto(`${PLUGIN}/jobs/nightly-report`);
    await expect(heading(page, 'nightly-report')).toBeVisible();
    await expect(page.getByText(/History shown is for this instance only/)).toBeVisible();
    await shoot(page, 'job-detail');

    await page.goto(`${PLUGIN}/runs/${RUNS['nightly-report']}`);
    await expect(page.getByText(/History shown is for this instance only/)).toBeVisible();
    await expect(page.getByText('Report built: 1,284 orders in 7 regions').first()).toBeVisible();
    await shoot(page, 'run-detail');

    await page.goto('/admin/settings/job-runs');
    await expect(page.getByText(/No lock: singleton jobs/)).toBeVisible();
    await shoot(page, 'settings');
  });
});

// --- Everything else (Postgres, cron on) ---

test.describe('pages and states', () => {
  test.skip(CRON_OFF, 'the Postgres leg');

  test('jobs list', async ({ page }) => {
    // By URL, not the menu: clicking Strapi's menu link leaves its "Job Runs" tooltip open in the
    // picture (the browser tests in e2e/ cover the menu link).
    await page.goto('/admin/plugins/job-runs');
    await expect(heading(page, 'Job Runs')).toBeVisible();
    await expect(page.getByText('Never', { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Didn't stop after timeout")).toBeVisible();
    await shoot(page, 'jobs-list');
  });

  test('job detail', async ({ page }) => {
    await page.goto(`${PLUGIN}/jobs/nightly-report`);
    await expect(heading(page, 'nightly-report')).toBeVisible();
    await expect(page.getByText('Abandoned')).toBeVisible();
    await expect(page.getByText('Lock lost')).toBeVisible();
    await expect(page.getByText('Interrupted')).toBeVisible();
    await shoot(page, 'job-detail-nightly-report');

    await page.getByRole('combobox', { name: 'Status' }).click();
    await expect(page.getByRole('option', { name: 'Interrupted' })).toBeVisible();
    await shoot(page, 'job-detail-status-filter-open', { fullPage: false, keepFocus: true });
    await page.getByRole('option', { name: 'Failed' }).click();
    await expect(page.getByText('Interrupted')).toHaveCount(0);
    await shoot(page, 'job-detail-filtered-failed');

    for (const name of [
      'sync-inventory',
      'reindex-media',
      'cleanup-temp',
      'refresh-search-index',
    ]) {
      await page.goto(`${PLUGIN}/jobs/${name}`);
      await expect(heading(page, name)).toBeVisible();
      await expect(page.getByRole('row').nth(1)).toBeVisible();
      await shoot(page, `job-detail-${name}`);
    }

    await page.goto(`${PLUGIN}/jobs/import-feed`);
    await page.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Interrupted' }).click();
    await expect(page.getByText('No interrupted runs.')).toBeVisible();
    await shoot(page, 'job-detail-empty-filtered');

    await page.goto(`${PLUGIN}/jobs/weekly-digest`);
    await expect(page.getByText(/No runs yet/)).toBeVisible();
    await shoot(page, 'job-detail-empty');
  });

  test('run detail: a run that succeeded, its logs and data', async ({ page }) => {
    await page.goto(`${PLUGIN}/jobs/nightly-report`);
    await page
      .getByRole('row')
      .filter({ hasText: 'Manual, by Alex Morgan' })
      .getByRole('link')
      .click();
    await expect(page.getByText('Report built: 1,284 orders in 7 regions')).toBeVisible();
    await expect(page.getByText('Report uploaded to storage')).toBeVisible();
    await shoot(page, 'run-detail-succeeded');
    await page.getByRole('button', { name: 'Show context' }).first().click();
    await expect(page.getByText('"orderIds"')).toBeVisible();
    await shoot(page, 'run-detail-context-open');
    await page.getByRole('checkbox', { name: 'Info' }).click();
    await expect(page.getByText('Fetching orders')).toHaveCount(0);
    await shoot(page, 'run-detail-levels-filtered');
    await page.getByRole('tab', { name: 'Data' }).click();
    await expect(page.getByText(/"orders": 1284/)).toBeVisible();
    await shoot(page, 'run-detail-data');
  });

  test('run detail: failures and derived badges', async ({ page }) => {
    const shots = [
      ['import-feed', 'run-detail-failed-stack', 'FeedFormatError'],
      ['sync-inventory', 'run-detail-timed-out', 'TimeoutError'],
      ['lockLost', 'run-detail-lock-lost', 'LockLostError'],
      ['interrupted', 'run-detail-interrupted', 'ShutdownError'],
      ['abandoned', 'run-detail-abandoned', 'Abandoned'],
      ['reindex-media', 'run-detail-overdue', "Didn't stop after timeout"],
      ['cleanup-temp', 'run-detail-skipped', 'Skipped'],
    ];
    for (const [key, name, text] of shots) {
      await page.goto(`${PLUGIN}/runs/${RUNS[key]}`);
      await expect(page.getByText(text).first()).toBeVisible();
      await shoot(page, name);
    }
    await page.goto(`${PLUGIN}/runs/${RUNS['import-feed']}`);
    await page.getByRole('button', { name: 'Stack trace' }).click();
    await expect(page.getByText(/at Object\.run|at run/).first()).toBeVisible();
    await shoot(page, 'run-detail-failed-stack-open');
    await page.goto(`${PLUGIN}/runs/${RUNS['cleanup-temp']}`);
    await page.getByRole('tab', { name: 'Data' }).click();
    await expect(page.getByText("This run didn't save any data.")).toBeVisible();
    await shoot(page, 'run-detail-skipped-data-empty');
  });

  test('run detail: too much data, context and log lines', async ({ page }) => {
    await page.goto(`${PLUGIN}/runs/${RUNS['export-orders']}`);
    await expect(page.getByText(/log lines weren't saved/)).toBeVisible();
    await shoot(page, 'run-detail-export-logs', { fullPage: false });
    // Under the first 100 lines and "Load more".
    await page.getByText(/log lines weren't saved/).scrollIntoViewIfNeeded();
    await shoot(page, 'run-detail-dropped-lines', { fullPage: false });
    await page.getByRole('button', { name: 'Show context' }).nth(1).click();
    await expect(page.getByText(/context too large/)).toBeVisible();
    await shoot(page, 'run-detail-context-too-large', { fullPage: false });
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect(page.getByText('Exported order 10150')).toBeVisible();
    await page.getByRole('button', { name: 'Load more' }).scrollIntoViewIfNeeded();
    await shoot(page, 'run-detail-load-more', { fullPage: false });
    await page.getByRole('tab', { name: 'Data' }).click();
    await expect(page.getByText(/data wasn't saved/)).toBeVisible();
    await shoot(page, 'run-detail-data-too-large');
  });

  test('actions: "Run now" and its refusals', async ({ page }) => {
    await page.goto(`${PLUGIN}/jobs/refresh-search-index`);
    await page.getByRole('button', { name: 'Run now' }).first().click();
    await expect(page.getByText('Run started.')).toBeVisible();
    await shoot(page, 'run-now-started', { fullPage: false });

    await page.goto(`${PLUGIN}/jobs/reindex-media`);
    await page.getByRole('button', { name: 'Run now' }).first().click();
    await expect(page.getByText(/already running on this instance/)).toBeVisible();
    await shoot(page, 'run-now-running', { fullPage: false });

    for (const [status, reason, text] of [
      [409, 'locked', /running on another instance/],
      [409, 'lock-capacity', /Too many singleton jobs/],
      [503, 'lock-failed', /its lock couldn't be taken/],
      [503, 'shutting-down', /shutting down/],
    ]) {
      await page.goto(`${PLUGIN}/jobs/nightly-report`);
      await stub(page, /\/jobs\/nightly-report\/trigger$/, refusal(status, reason));
      await page.getByRole('button', { name: 'Run now' }).first().click();
      await expect(page.getByText(text)).toBeVisible();
      await shoot(page, `run-now-${reason}-stubbed`, { fullPage: false });
      await page.unrouteAll();
    }

    // The newest run of reindex-media is still going: its page updates itself.
    await page.goto(`${PLUGIN}/runs/${RUNS['reindex-media']}`);
    await expect(page.getByText('Updating every 5 s')).toBeVisible();
    await shoot(page, 'run-detail-live', { fullPage: false });
  });

  test('settings and "Run maintenance"', async ({ page }) => {
    await page.goto(PLUGIN);
    await page
      .getByRole('link', { name: 'Settings' })
      .and(page.locator('[href$="/settings/job-runs"]'))
      .click();
    await expect(heading(page, 'Job Runs settings')).toBeVisible();
    await expect(page.getByText(/held on this instance/)).toBeVisible();
    await shoot(page, 'settings');
    await page.getByRole('button', { name: 'Run maintenance' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText('Delete runs past their retention now?')).toBeVisible();
    await shoot(page, 'settings-maintenance-dialog', { fullPage: false, keepFocus: true });
    await dialog.getByRole('button', { name: 'Run maintenance' }).click();
    await expect(page.getByText(/Maintenance (started|is already running)\./)).toBeVisible();
    await shoot(page, 'settings-maintenance-started', { fullPage: false });
    await page.goto('/admin/settings');
    await expect(page.getByRole('link', { name: 'Configuration' }).first()).toBeVisible();
    await shoot(page, 'settings-menu', { fullPage: false });
  });

  test('dark theme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(PLUGIN);
    await expect(heading(page, 'Job Runs')).toBeVisible();
    await shoot(page, 'dark-jobs-list');
    await page.goto(`${PLUGIN}/runs/${RUNS['import-feed']}`);
    await expect(page.getByText('FeedFormatError')).toBeVisible();
    await shoot(page, 'dark-run-detail-failed');
    await page.goto('/admin/settings/job-runs');
    await expect(heading(page, 'Job Runs settings')).toBeVisible();
    await shoot(page, 'dark-settings');
  });

  test('not found, errors, loading, no jobs', async ({ page }) => {
    await page.goto(`${PLUGIN}/jobs/no-such-job`);
    await expect(page.getByText(/There's no job named no-such-job/)).toBeVisible();
    await shoot(page, 'state-job-not-found');
    await page.goto(`${PLUGIN}/runs/01KDEMO0000000000000000000`);
    await expect(page.getByText(/There's no run/)).toBeVisible();
    await shoot(page, 'state-run-not-found');
    await page.goto(`${PLUGIN}/nothing-here`);
    await shoot(page, 'state-unknown-page');

    await stub(page, /^\/jobs(\?|$)/, (route) => route.fulfill({ status: 503, body: '{}' }));
    await page.goto(PLUGIN);
    await expect(page.getByText(/isn't answering/)).toBeVisible();
    await shoot(page, 'state-unavailable-stubbed');
    await page.unrouteAll();

    await stub(page, /^\/jobs\/nightly-report\/runs/, (route) =>
      route.fulfill({ status: 500, body: '{}' })
    );
    await page.goto(`${PLUGIN}/jobs/nightly-report`);
    await expect(page.getByText(/Couldn't load this page/)).toBeVisible();
    await shoot(page, 'state-error-stubbed');
    await page.unrouteAll();

    // Never answered: the loader stays.
    await stub(page, /^\/settings$/, () => {});
    await page.goto('/admin/settings/job-runs');
    await expect(heading(page, 'Job Runs settings')).toBeVisible();
    await page.waitForTimeout(1000);
    await shoot(page, 'state-loading-stubbed');
    await page.unrouteAll({ behavior: 'ignoreErrors' });

    await stub(page, /^\/jobs(\?|$)/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      // A new app: only the plugin's own jobs (v0.9.0: "No jobs yet." above them, F-051-3).
      body.data.jobs = body.data.jobs.filter((job) => job.internal);
      await route.fulfill({ response, json: body });
    });
    await page.goto(PLUGIN);
    await expect(page.getByText(/No jobs yet/)).toBeVisible();
    await shoot(page, 'state-no-jobs-stubbed');
    await page.unrouteAll();
  });

  test('a user with read but not trigger', async ({ reader }) => {
    const page = await reader.newPage();
    await page.goto('/admin');
    await page.getByRole('link', { name: 'Job Runs' }).click();
    await expect(heading(page, 'Job Runs')).toBeVisible();
    await shoot(page, 'reader-jobs-list');
    await page.goto(`${PLUGIN}/jobs/nightly-report`);
    await expect(heading(page, 'nightly-report')).toBeVisible();
    await expect(page.getByRole('row').nth(1)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run now' })).toHaveCount(0);
    await shoot(page, 'reader-job-detail');
    await page.goto(`${PLUGIN}/jobs/weekly-digest`);
    await expect(page.getByText(/No runs yet/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run now' })).toHaveCount(0);
    await shoot(page, 'reader-job-detail-empty');
    await page.goto('/admin/settings/job-runs');
    await expect(heading(page, 'Job Runs settings')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run maintenance' })).toHaveCount(0);
    await shoot(page, 'reader-settings');
    await page.close();
  });
});
