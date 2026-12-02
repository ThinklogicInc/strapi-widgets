/**
 * Admin customisation for Content Tree's compat app (copied over apps/compat-app by the compat
 * runner). Turns off the "new Strapi version available" notice: legs run older Strapi versions on
 * purpose, and the notice's badge would otherwise appear in the README screenshots
 * (screenshots/capture.spec.mjs). Loosely typed: built on every Strapi version in compat.json.
 */
export default {
  config: {
    notifications: { releases: false },
  },
  bootstrap() {},
};
