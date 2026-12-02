/**
 * Takes the README screenshots on the demo site that seed.mjs builds (see playwright.config.mjs).
 * One test, in order, signed in once (Strapi rate-limits logins). Each shot waits for the content
 * it is meant to show, so a changed UI fails here instead of producing a wrong picture. Nothing is
 * changed in the app: the move dialog is opened and cancelled.
 */
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

const PLUGIN = '/admin/plugins/content-tree';
const OUT = process.env.SCREENSHOTS_DIR;

/** The tree item for a folder, by its exact name (its accessible name may add counts). */
const folder = (scope, name) =>
  scope
    .getByRole('treeitem')
    .filter({ has: scope.page().getByText(name, { exact: true }) })
    .first();

/**
 * Expands a folder in a tree (selecting a folder doesn't expand it) with the tree's keyboard
 * pattern (ArrowRight on a collapsed item), as a keyboard user would; no-op when already open.
 */
const expand = async (scope, name) => {
  const item = folder(scope, name);
  if ((await item.getAttribute('aria-expanded')) !== 'true') {
    await item.focus();
    await item.press('ArrowRight');
  }
  await expect(item).toHaveAttribute('aria-expanded', 'true');
};

const shoot = async (page, name) => {
  // No hover or focus rings in the picture, and no notification toast.
  await page.mouse.move(0, 0);
  await page.evaluate(
    () => document.activeElement instanceof HTMLElement && document.activeElement.blur()
  );
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled', caret: 'hide' });
};

/** Strapi's guided tour or "what's new" popups, when a version shows them. */
const dismissPopups = async (page) => {
  for (const name of [/skip/i, /close/i, /got it/i]) {
    const button = page.getByRole('dialog').getByRole('button', { name }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click();
    }
  }
};

test('README screenshots', async ({ page }) => {
  test.skip(!OUT, 'SCREENSHOTS_DIR is needed (the compat runner sets it)');
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  test.skip(!email || !password, 'SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are needed');

  // Browser errors explain a page that never finishes loading; printed, never the password.
  page.on('pageerror', (error) =>
    console.log(
      `[browser] page error: ${(error.stack ?? error.message).split('\n').slice(0, 6).join(' | ')}`
    )
  );
  page.on('console', (message) => {
    if (message.type() === 'error') console.log(`[browser] console: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      console.log(`[browser] ${response.status()} ${new URL(response.url()).pathname}`);
    }
  });

  await page.goto('/admin/auth/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Login' }).click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
  await dismissPopups(page);

  // 1. The folder view: tree, subfolders and one list of mixed entries. Opened from the main
  // menu, as an editor would.
  await page.getByRole('link', { name: 'Content Tree' }).click();
  await expect(page).toHaveURL(new RegExp(`${PLUGIN}$`));
  const tree = page.getByRole('tree').first();
  await expand(tree, 'Documentation');
  await expand(tree, 'Guides');
  await folder(tree, 'Documentation').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Documentation' })).toBeVisible();
  await expect(page.getByText('Glossary of terms', { exact: true })).toBeVisible();
  await expect(page.getByText('Getting started').first()).toBeVisible();
  await dismissPopups(page);
  await shoot(page, 'folder-view');

  // 2. One type picked: its own columns, search and filters.
  await expand(tree, 'Blog');
  await folder(tree, 'Product updates').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Product updates' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Content type' }).click();
  await page.getByRole('option', { name: 'Article' }).click();
  await expect(page.getByText('Spring release: faster search', { exact: true })).toBeVisible();
  await shoot(page, 'type-view');

  // 3. Moving entries: two rows ticked in the root, the "Move to folder" dialog open.
  await folder(tree, 'Root').click();
  for (const title of ['Privacy policy', 'Terms of service']) {
    await page.getByRole('row').filter({ hasText: title }).getByRole('checkbox').check();
  }
  await page.getByRole('button', { name: 'Move to folder' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Move to folder' })).toBeVisible();
  await folder(dialog, 'Landing pages').click();
  await shoot(page, 'move-to-folder');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  // 4. The Folder panel on an entry's edit screen.
  await folder(tree, 'Product updates').click();
  await page.getByText('Spring release: faster search', { exact: true }).first().click();
  await expect(page).toHaveURL(/content-manager\/collection-types\/api::article\.article\//);
  await expect(page.getByText('Folder', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Product updates').first()).toBeVisible();
  await shoot(page, 'folder-panel');

  // 5. Settings: enabled types and folder depth.
  await page.goto('/admin/settings/content-tree');
  await expect(page.getByText('Folder depth')).toBeVisible();
  await shoot(page, 'settings');
});
