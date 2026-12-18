# @thinklogicinc/strapi-provider-job-runs-logs-mongodb

## 1.0.0

### Major Changes

- 1.0.0 goes with Job Runs 1.0.0. The provider now declares its peer dependency on `@thinklogicinc/strapi-plugin-job-runs` (`^1.0.0`), so npm and pnpm warn when the plugin's major doesn't match. No change to its options, indexes or behaviour.

### Patch Changes

- Updated dependencies
  - @thinklogicinc/strapi-plugin-job-runs@1.0.0

## 1.0.0-rc.0

### Major Changes

- 1.0.0 goes with Job Runs 1.0.0. The provider now declares its peer dependency on `@thinklogicinc/strapi-plugin-job-runs` (`^1.0.0`), so npm and pnpm warn when the plugin's major doesn't match. No change to its options, indexes or behaviour.

### Patch Changes

- Updated dependencies
  - @thinklogicinc/strapi-plugin-job-runs@1.0.0-rc.0

## 0.9.0

### Minor Changes

- First release, alongside Job Runs 0.9.0 (the provider's major always matches the plugin's): a log store for Job Runs that saves run logs in MongoDB 7.0 or later, or in Azure Cosmos DB for MongoDB (vCore). Set `logStore: { provider: "@thinklogicinc/strapi-provider-job-runs-logs-mongodb", providerOptions: { uri, database } }`. It creates its two indexes at startup (or warns when `createIndexes` is `false`), deletes old lines through the plugin's retention, reports its health on the settings page, and never logs or shows the connection string.
