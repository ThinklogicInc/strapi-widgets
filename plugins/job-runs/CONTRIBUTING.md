# Contributing to Job Runs

Bug reports, questions and ideas are welcome, as **issues**. We don't accept pull requests. This page explains why, and how to build the plugin yourself.

## Where the code lives

The public repository [ThinklogicInc/strapi-widgets](https://github.com/ThinklogicInc/strapi-widgets) is a **read-only mirror** of our internal repository, updated with each release. It holds several Strapi plugins; this one is in `plugins/job-runs/`.

## Issues

- **Bugs, questions and feature requests:** open an issue at https://github.com/ThinklogicInc/strapi-widgets/issues and start the title with `[job-runs]`. For a bug, include the plugin, Strapi, Node.js and database versions, and the steps to reproduce it. If you've found a fix, describe it in the issue: we'll make the change ourselves.
- **Security problems:** never in a public issue. Follow [SECURITY.md](SECURITY.md).

## Pull requests

We don't accept pull requests, and close them with a pointer to this page. The plugin is developed in our internal repository, and the mirror only receives release snapshots, so there's no branch a pull request could be merged into. Please open an issue instead.

The code is MIT-licensed, so you're free to fork it and change it for your own use.

## Building it yourself

<!-- plugin-specific -->
This plugin lives in a monorepo with other Strapi plugins:

```
plugins/job-runs/                   this plugin
packages/job-runs-provider-kit/     the provider contracts and their conformance suites
packages/job-runs-logs-mongodb/     the MongoDB log store, an add-on provider
packages/                           shared test utilities
apps/sandbox/         a Strapi app for development and tests
orchestration/        Aspire setup for local services
```

You need Node.js 24 with Corepack (pnpm's version is pinned in the workspace), and for the recommended setup Docker and the .NET SDK with the Aspire CLI. From the repository root:

```bash
pnpm install                 # strictly from the lockfile
pnpm run check-prereqs       # what's missing, and how to install it
pnpm dev                     # Postgres, the plugin's watch build and two Strapi instances
pnpm dev:lite                # or: SQLite and one Strapi instance, no Docker or .NET
pnpm --filter @thinklogicinc/strapi-plugin-job-runs run test    # unit tests
pnpm run test:integration    # API and lock-provider tests on SQLite and Postgres (Docker)
pnpm compat plugins/job-runs --strapi 5.60.0                 # one compatibility leg
pnpm check                   # Biome, type checks and the workspace rules
pnpm changeset               # describe your change for the changelog
```

The lock providers' own tests run against a Postgres container, without Strapi: `pnpm --filter @thinklogicinc/strapi-plugin-job-runs run test:integration`. The MongoDB log store's run on MongoDB 7.0, 8.0 and 9.0 and DocumentDB Local containers: `pnpm --filter @thinklogicinc/strapi-provider-job-runs-logs-mongodb run test:integration` (`JOB_RUNS_MONGODB_SERVERS=mongo-9` runs one). Its compatibility leg: `pnpm compat plugins/job-runs --strapi 5.60.0 --db postgres --mongodb --with-package packages/job-runs-logs-mongodb`. Unstable Strapi or Knex internals are used only in `server/src/adapters/`.

Use TypeScript strict mode, and give default exports of server modules explicit types. The plugin stays free of runtime dependencies; a provider may have one only when it can't work without it (the MongoDB log store needs MongoDB's driver), and it's reviewed first.
<!-- /plugin-specific -->
