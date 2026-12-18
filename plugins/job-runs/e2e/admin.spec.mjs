/**
 * The admin pages (spec §12; read-only in v0.7.0, actions and settings in v0.8.0) in a real
 * browser, on the jobs the compat overlay registers (plugins/job-runs/compat/app): `compat-tick`
 * (every second, every second run fails), `compat-logs` (one line each from ctx.log, strapi.log
 * and captureLog; the smoke test has run it), `compat-singleton` and `compat-slow` (manual, about
 * 8 s, a line a second). See playwright.config.mjs for the environment.
 */
import { expect, PLUGIN, test } from './fixtures.mjs';

test('the menu opens the jobs list, with each job, its schedule and its latest run', async ({
  page,
}) => {
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Job Runs' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Job Runs' })).toBeVisible();
  for (const name of ['compat-logs', 'compat-singleton', 'compat-tick', 'job-runs:maintenance']) {
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  }
  const tick = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: 'compat-tick' }) });
  await expect(tick.getByText('Every second')).toBeVisible();
  await expect(tick.getByText(/Succeeded|Failed|Running/).first()).toBeVisible();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: 'compat-singleton' })
      .getByText('Singleton', { exact: true })
  ).toBeVisible();
  await expect(page.getByText('Plugin job')).toBeVisible();
});

test('a job’s runs filter by status and open the run, with its error and data', async ({
  page,
}) => {
  await page.goto(PLUGIN);
  await page.getByRole('link', { name: 'compat-tick', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'compat-tick' })).toBeVisible();
  await expect(page.getByText(/Schedule: Every second/)).toBeVisible();

  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Failed' }).click();
  const rows = page.getByRole('row');
  await expect(rows.nth(1)).toBeVisible();
  await expect(rows.nth(1).getByText('Failed')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Succeeded' })).toHaveCount(0);

  await rows.nth(1).getByRole('link').click();
  await expect(page).toHaveURL(/\/plugins\/job-runs\/runs\//);
  await expect(page.getByRole('heading', { level: 1, name: /^Run / })).toBeVisible();
  await expect(page.getByText('every second tick fails on purpose')).toBeVisible();
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page.getByText(/"tick": \d+/)).toBeVisible();

  await page.getByRole('link', { name: 'compat-tick' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'compat-tick' })).toBeVisible();
});

test('a run’s log lines show their source, and filter by level', async ({ page }) => {
  await page.goto(`${PLUGIN}/jobs/compat-logs`);
  await page.getByRole('row').nth(1).getByRole('link').click();
  await expect(page.getByRole('tab', { name: /^Logs \(\d+\)$/ })).toBeVisible();
  for (const [message, source] of [
    ['compat line from ctx.log', 'job'],
    ['compat line from strapi.log', 'strapi'],
    ['compat line from captureLog', 'app'],
  ]) {
    const row = page.getByRole('row').filter({ hasText: message });
    await expect(row).toBeVisible();
    await expect(row.getByText(source, { exact: true })).toBeVisible();
  }
  await page.getByRole('checkbox', { name: 'Info' }).click();
  await expect(page.getByText('compat line from captureLog')).toBeVisible(); // warn
  await expect(page.getByText('compat line from ctx.log')).toHaveCount(0);
});

test('unknown jobs and runs say so, with a way back', async ({ page }) => {
  await page.goto(`${PLUGIN}/jobs/no-such-job`);
  await expect(page.getByText(/There's no job named no-such-job/)).toBeVisible();
  await page.getByRole('link', { name: 'Back to jobs' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Job Runs' })).toBeVisible();
  await page.goto(`${PLUGIN}/runs/not-a-run-id`);
  await expect(page.getByText(/There's no run not-a-run-id/)).toBeVisible();
});

test('"Run now" starts a run that appears on its own, and its page follows it to the end', async ({
  page,
}) => {
  await page.goto(`${PLUGIN}/jobs/compat-slow`);
  await expect(page.getByRole('heading', { level: 1, name: 'compat-slow' })).toBeVisible();
  await page.getByRole('button', { name: 'Run now' }).first().click();
  await expect(page.getByText('Run started.')).toBeVisible();
  // The table shows the new run without a reload (UI-022).
  await expect(page.getByRole('row').filter({ hasText: 'Running' }).first()).toBeVisible();

  // Strapi's notifications open their link in a new tab (v0.8.1 review, Q11).
  const [runPage] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'Open the run' }).click(),
  ]);
  await expect(runPage).toHaveURL(/\/plugins\/job-runs\/runs\//);
  await expect(runPage.getByText('Updating every 5 s')).toBeVisible();
  // New lines arrive while the page is open (UI-036), then the run finishes on its own.
  await expect(runPage.getByText('compat-slow step 8')).toBeVisible({ timeout: 20_000 });
  await expect(runPage.getByText('Succeeded').first()).toBeVisible({ timeout: 15_000 });
  await expect(runPage.getByText('Updating every 5 s')).toHaveCount(0);
  await expect(runPage.getByText('compat-slow step 1', { exact: true })).toHaveCount(1);
  await runPage.close();
});

test('the settings page shows the configuration, and runs maintenance after a confirmation', async ({
  page,
}) => {
  await page.goto(PLUGIN);
  // The page's own link, not Strapi's "Settings" menu item.
  await page
    .getByRole('link', { name: 'Settings' })
    .and(page.locator('[href$="/settings/job-runs"]'))
    .click();
  await expect(page).toHaveURL(/\/admin\/settings\/job-runs$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Job Runs settings' })).toBeVisible();
  for (const section of ['Storage and locking', 'Runs and logs', 'This instance']) {
    await expect(page.getByRole('heading', { level: 2, name: section })).toBeVisible();
  }
  await expect(page.getByText(/locks? held on this instance/)).toBeVisible();
  await expect(page.getByText('providerOptions')).toHaveCount(0);

  await page.getByRole('button', { name: 'Run maintenance' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('Delete runs past their retention now?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Run maintenance' }).click();
  await expect(page.getByText(/Maintenance (started|is already running)\./)).toBeVisible();

  // Also in Strapi's Settings menu (UI-040).
  await page.goto('/admin/settings');
  // Under "Job Runs" (other plugins have a "Configuration" link too).
  await page
    .getByRole('navigation', { name: 'Settings' })
    .getByRole('link', { name: 'Configuration' })
    .and(page.locator('[href$="/settings/job-runs"]'))
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Job Runs settings' })).toBeVisible();
});

test('the Singleton and Plugin job badges are the same height (v0.8.1 review)', async ({
  page,
}) => {
  await page.goto(PLUGIN);
  const row = page.getByRole('row').filter({ hasText: 'job-runs:maintenance' });
  const height = (word) =>
    row.evaluate((tr, w) => {
      // The outermost element whose whole text is the word: the Badge itself.
      const all = [...tr.querySelectorAll('div, span')].filter((el) => el.textContent.trim() === w);
      const badge = all.find((el) => !all.includes(el.parentElement));
      return badge?.getBoundingClientRect().height;
    }, word);
  await expect(row.getByText('Plugin job')).toBeVisible();
  expect(await height('Singleton')).toBe(await height('Plugin job'));
});
