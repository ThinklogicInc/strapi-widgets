/**
 * Automated accessibility checks (v0.8.1 review, UI-053): axe-core on every job-runs page and
 * state, WCAG 2.2 A and AA rules. Only the plugin's own content is checked (the page's `main`, and
 * dialogs it opens): Strapi's menu and layout around it aren't ours to fix. A manual keyboard pass
 * complements these checks; it's recorded with the maintainers' UI review notes.
 */
import AxeBuilder from '@axe-core/playwright';

import { expect, PLUGIN, test } from './fixtures.mjs';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Reduced motion, so axe measures the colours a reader sees, not a frame of an animation: the
 * Design System fades popovers in (a `SingleSelect`'s options go from opacity 0 to 1 in 200 ms)
 * only under `prefers-reduced-motion: no-preference`. Without this, axe read the status filter's
 * options mid-fade as #fbfbfc on white (1.03:1); settled, they're `neutral800` (12.4:1). Set per
 * page: the logged-in context is shared by the worker (fixtures.mjs), so `test.use` can't.
 */
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

/** Fails with each violation's rule, impact and the elements it found. */
const expectNoViolations = async (page, include = 'main') => {
  const { violations } = await new AxeBuilder({ page }).include(include).withTags(TAGS).analyze();
  // The element's HTML and axe's summary (for contrast: both colours and the ratio), since the
  // selectors are generated class names.
  const found = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n${v.nodes
        .map((n) => `  ${n.html.slice(0, 160)}\n    ${n.failureSummary?.replace(/\n/g, ' ')}`)
        .join('\n')}`
  );
  expect(found, found.join('\n')).toEqual([]);
};

test('the jobs list', async ({ page }) => {
  await page.goto(PLUGIN);
  await expect(page.getByRole('link', { name: 'compat-tick', exact: true })).toBeVisible();
  await expectNoViolations(page);
});

test('a job’s runs, and the status filter open', async ({ page }) => {
  await page.goto(`${PLUGIN}/jobs/compat-tick`);
  await expect(page.getByRole('row').nth(1)).toBeVisible();
  await expectNoViolations(page);
  await page.getByRole('combobox', { name: 'Status' }).click();
  await expect(page.getByRole('option', { name: 'Failed' })).toBeVisible();
  await expectNoViolations(page, '[role="listbox"]');
});

test('a failed run: header, error, data', async ({ page }) => {
  await page.goto(`${PLUGIN}/jobs/compat-tick`);
  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Failed' }).click();
  await expect(page.getByRole('row').nth(1).getByText('Failed')).toBeVisible();
  await page.getByRole('row').nth(1).getByRole('link').click();
  await expect(page.getByText('every second tick fails on purpose')).toBeVisible();
  await expectNoViolations(page);
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page.getByText(/"tick": \d+/)).toBeVisible();
  await expectNoViolations(page);
});

test('a run’s logs, with a line’s context open', async ({ page }) => {
  await page.goto(`${PLUGIN}/jobs/compat-logs`);
  await page.getByRole('row').nth(1).getByRole('link').click();
  await expect(page.getByText('compat line from ctx.log')).toBeVisible();
  await expectNoViolations(page);
  // compat-logs' strapi.log line has a context object (its `apiKey` redacted).
  await page.getByRole('button', { name: 'Show context' }).first().click();
  await expect(page.getByRole('button', { name: 'Hide context' }).first()).toBeVisible();
  await expectNoViolations(page);
});

test('the not-found states', async ({ page }) => {
  await page.goto(`${PLUGIN}/jobs/no-such-job`);
  await expect(page.getByText(/There's no job named no-such-job/)).toBeVisible();
  await expectNoViolations(page);
  await page.goto(`${PLUGIN}/runs/not-a-run-id`);
  await expect(page.getByText(/There's no run not-a-run-id/)).toBeVisible();
  await expectNoViolations(page);
});

test('the settings page, and the maintenance confirmation', async ({ page }) => {
  await page.goto('/admin/settings/job-runs');
  await expect(page.getByRole('heading', { level: 1, name: 'Job Runs settings' })).toBeVisible();
  await expectNoViolations(page);
  await page.getByRole('button', { name: 'Run maintenance' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expectNoViolations(page, '[role="alertdialog"]');
  await page.keyboard.press('Escape');
  // The dialog gives focus back to its button (accessibility baseline, "Keyboard").
  await expect(page.getByRole('button', { name: 'Run maintenance' })).toBeFocused();
});
