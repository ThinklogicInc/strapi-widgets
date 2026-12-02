/**
 * Copied over apps/compat-app's config/plugins.ts by the compat runner. Enables Content Tree for
 * the Article and Page types in compat/app/src/api (Note stays off on purpose), which is what
 * compat/smoke.mjs expects. Loosely typed: this app is built on every Strapi version in
 * compat.json, back to the floor.
 */
// biome-ignore lint/suspicious/noExplicitAny: version-agnostic config (see above)
export default ({ env }: { env: any }) => ({
  'content-tree': {
    enabled: true,
    config: {
      contentTypes: ['api::article.article', 'api::page.page'],
      maxDepth: env.int('CONTENT_TREE_MAX_DEPTH', 3),
    },
  },
});
