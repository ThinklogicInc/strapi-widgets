import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The Design System and its icons declare `"type": "module"` but point `main` at a CommonJS build,
 * which Node can't load; their ES module build is `module`. Component tests use that one.
 */
const require = createRequire(import.meta.url);
const ESM_ONLY = ['@strapi/design-system', '@strapi/icons', '@strapi/ui-primitives'];
const esmBuild = (pkg: string) => {
  // ui-primitives is the Design System's own dependency: resolve it from there.
  const from =
    pkg === '@strapi/ui-primitives'
      ? createRequire(require.resolve('@strapi/design-system'))
      : require;
  const dir = dirname(from.resolve(`${pkg}/package.json`));
  return join(dir, (from(`${pkg}/package.json`) as { module: string }).module);
};

/**
 * Unit tests for the plugin's server and admin code. Provider tests against a real Postgres
 * (`*.int.test.ts`) use vitest.integration.config.mts; API tests run in apps/sandbox.
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [
      ...ESM_ONLY.map((pkg) => ({ find: new RegExp(`^${pkg}$`), replacement: esmBuild(pkg) })),
      // The real module is the whole admin app; component tests get a small stand-in.
      {
        find: /^@strapi\/strapi\/admin$/,
        replacement: join(import.meta.dirname, 'admin/src/testing/strapi-admin.tsx'),
      },
    ],
  },
  test: {
    environment: 'node',
    // Admin component tests (`*.test.tsx`) opt into jsdom with an `@vitest-environment` comment.
    include: ['server/src/**/*.test.ts', 'admin/src/**/*.test.{ts,tsx}'],
    exclude: ['**/*.int.test.ts', '**/node_modules/**'],
    server: { deps: { inline: ESM_ONLY.map((pkg) => new RegExp(pkg)) } },
  },
});
