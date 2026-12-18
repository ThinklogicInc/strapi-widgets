/**
 * Shared by the browser tests: `test` with a logged-in admin `page`, and the plugin's base path.
 * See playwright.config.mjs for the environment.
 */
import { test as base, expect } from '@playwright/test';

export { expect };

export const PLUGIN = '/admin/plugins/job-runs';

/**
 * One login per worker, shared by every test: Strapi rate-limits `POST /admin/login`, and a login
 * before each test hit it (429) once there were more than a handful of tests. The session lives
 * only in this browser context, never in a file (no storage-state file holds the admin's token).
 */
export const test = base.extend({
  admin: [
    async ({ browser }, use) => {
      const email = process.env.SEED_ADMIN_EMAIL;
      const password = process.env.SEED_ADMIN_PASSWORD;
      if (!email || !password) {
        await use(null);
        return;
      }
      const context = await browser.newContext({
        baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:1337',
      });
      const page = await context.newPage();
      await page.goto('/admin/auth/login');
      // By name: the labels end with a required-field asterisk, and "Password" also names the
      // show-password button.
      await page.locator('input[name="email"]').fill(email);
      await page.locator('input[name="password"]').fill(password);
      await page.getByRole('button', { name: 'Login' }).click();
      await expect(page).not.toHaveURL(/\/auth\/login/);
      await page.close();
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  page: async ({ admin }, use) => {
    test.skip(!admin, 'SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are needed');
    const page = await admin.newPage();
    await use(page);
    await page.close();
  },
});
