# @thinklogicinc/test-utils

Shared test helpers for the workspace. Dev-only and private: never published, and never a runtime dependency of a plugin.

| Import | What it gives you |
|---|---|
| `@thinklogicinc/test-utils/strapi` | `setupStrapi({ appDir, database, env, keepDatabase })` boots a compiled Strapi app in the test process and mounts its server without a port (drive it with `supertest(strapi.server.httpServer)`). Each boot starts from an empty SQLite file unless `keepDatabase: true`, which restart tests use. `teardownStrapi(strapi)` includes the spike S7 fix, so Vitest's forked workers don't fail with EPIPE. `createSuperAdmin(strapi)` returns generated credentials. `createAdmin(strapi, { email, permissions })` creates an admin whose role holds only those action UIDs (for `403` tests). |
| `@thinklogicinc/test-utils/postgres` | `startPostgres()` starts **postgres:18.6** (the AppHost's image) through Testcontainers, as `strapi-plugins-test-pg-<random>`. `createDatabase(url, name)` creates an empty database per Vitest worker; names are checked, because identifiers can't be query parameters. |
| `@thinklogicinc/test-utils/vitest/postgres-global-setup` | Vitest `globalSetup`: one container per run; tests call `inject('postgresUrl')`. Without Docker, Postgres tests skip locally and fail in CI. |
| `@thinklogicinc/test-utils/mongodb` | `startMongoServer(key)` starts one of `MONGODB_SERVERS` through Testcontainers: `mongo-7`, `mongo-8`, `mongo-9` (MongoDB 7.0, 8.0, 9.0) or `documentdb` (DocumentDB Local, the engine behind Azure Cosmos DB for MongoDB vCore, with its telemetry off). Images are pinned by digest. Containers are named `strapi-plugins-test-mongo-<random>` or `strapi-plugins-test-documentdb-<random>`, have a random password, and are removed with their volumes by `stop()`. The returned `uri` holds the password: never print it. |
| `@thinklogicinc/test-utils/vitest/mongodb-global-setup` | Vitest `globalSetup`: every server in parallel; tests call `inject('mongoServers')` (a list of `{ key, uri }`). `JOB_RUNS_MONGODB_SERVERS=mongo-8,documentdb` picks a subset (CI leaves out `mongo-8`: MongoDB 8.0 refuses to start on Linux kernels 6.19 to 7.0.13, which the hosted agents run). A server that refuses to start fails with its own fatal log message. Without Docker, the list is empty locally and the run fails in CI. |
| `@thinklogicinc/test-utils/compat` | The compat runner's pure helpers (unit-tested). |

Use Vitest's `pool: 'forks'` for Strapi tests: Strapi sets a global `strapi` and process listeners (S7). SQLite tests use one file per worker.

## The compat runner

One leg of a plugin's Strapi compatibility matrix (ADR-0012, ADR-0015 decision 4), generalised from content-tree's `compat-check.js`. It works the same locally and in CI.

```bash
pnpm --filter <plugin package> run build
pnpm compat <plugin folder> --strapi <x.y.z | latest-5> [--db sqlite|postgres]
            [--tarball f.tgz] [--smoke file] [--work-dir dir] [--log-dir dir] [--legacy-peer-deps] [--keep] [--e2e] [--screenshots dir] [--second-instance]
            [--mongodb] [--with-package packages/<name>]... [--with-tarball f.tgz]...
```

1. **Release age:** a supported leg (an exact version) must be published before the run's cutoff: **midnight UTC at the start of the day 7 days ago**, so always at least 7 days old. The runner checks npm's publish date first and explains if it's too new. `latest-5` is the informational leg: it installs the newest 5.x and runs only in pipelines with no secrets.
2. **Pack:** `pnpm pack` of the built plugin, so `workspace:` and `catalog:` versions are resolved.
3. **App:** copies `apps/compat-app` to a work folder (in the OS temp folder, `strapi-plugins-compat-*`), then the plugin's **`compat/app/`** overlay if it has one: config, fixture content types, a seed.
4. **Install with npm, as an adopter would:** every `@strapi/*` pinned to the leg's version, the plugin as a `file:` dependency. Supported legs add `--before=<that midnight>`. Every run of a day sees the same packages. If npm still finds no version of something before the cutoff (`ETARGET`: a release that spans it), the runner retries once with the midnight before. An earlier cutoff only makes the 7-day rule stricter. (An exact "7 days ago" cutoff could fall in the middle of a multi-package release: on 2026-12-09 at 17:21 UTC, `@babel/core` 7.29.17 was in and the `@babel/code-frame` it needs wasn't, for about five minutes.) Strapi's own packages (the `@strapi/*` dependencies of `@strapi/strapi` at that exact version) are also pinned with npm `overrides`, and the leg fails if any of them is installed at another version. Without that, Strapi packages that declare others as `^5.0.0` peers pulled in the newest 5.x (`@strapi/admin` and `@strapi/content-manager` 5.64.0 beside 5.60.0), and the admin UI of an older leg broke (two copies of its API store; found 2026-12-02). The API-only smoke tests didn't notice, so legs below the newest Strapi weren't clean before that date.
5. **Run:** `strapi build`, then `strapi start` in production mode, with throwaway secrets, `COMPAT_SEED=true` and a random free port. SQLite by default; `--db postgres` uses Testcontainers.
5b. **Type check, when the plugin has `compat/types.ts`:** the file is copied into the app's `src/`, and the app is type-checked with its own tsconfig (`tsc --noEmit`; Strapi's server settings, `node10` resolution), with `strict` on and then off, against the installed tarball. It proves the published types work in an adopter's TypeScript app, strict or not.
6. **Smoke test:** the plugin's **`compat/smoke.mjs`** (or `--smoke`), with `BASE_URL`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` and `EXPECT_STRAPI_VERSION`. This is content-tree's existing interface, so its smoke test works unchanged. The leg also fails if the seed password appears in Strapi's log.

7. **Browser tests, with `--e2e`:** the plugin's Playwright tests (`<plugin>/e2e/playwright.config.mjs`, with `@playwright/test` as the plugin's dev dependency) against the same running app, with the same environment. Install the browser once first: `pnpm --filter <plugin package> exec playwright install chromium`. The seed password is removed from Playwright's output, and the leg fails if it appears in any file Playwright wrote (failure screenshots go to `<log-dir>/e2e`). job-runs uses it, locally and in its weekly canary.
8. **Screenshots, with `--screenshots <dir>`:** the plugin's screenshot script (`<plugin>/screenshots/playwright.config.mjs`) against the same app, after the smoke test, with `SCREENSHOTS_DIR` set to `<dir>` (created if missing) and the same environment. For a plugin's README images, from demo content only, on a fresh app: content-tree's `screenshots/seed.mjs` builds a made-up site first, then `capture.spec.mjs` writes the PNGs. Needs an exact Strapi version (not `latest-5`), so the pictures match a tested version. The same password rules as `--e2e` apply, to Playwright's output and to `<dir>`. Example: `pnpm compat plugins/content-tree --strapi 5.60.0 --screenshots plugins/content-tree/docs/images`.
9. **Extra workspace packages, with `--with-package packages/<name>`** (repeatable): each is built, packed and installed into the app beside the plugin, the same way, for a plugin that's tested with a provider package. **`--mongodb`** starts a MongoDB 9.0 container (`startMongoServer('mongo-9')`; MongoDB 8.0 won't start on the hosted agents' kernel) and passes its URI to the app as `COMPAT_MONGODB_URI`; only the container's name is printed. job-runs' MongoDB legs use both: `pnpm compat plugins/job-runs --strapi 5.60.0 --db postgres --mongodb --with-package packages/job-runs-logs-mongodb`. In CI, a `compat.json` leg sets them with `"mongodb": true` and `"extraPackages": [...]`; a package the Pack job already packed (a plugin's provider) is passed as **`--with-tarball <file.tgz>`** instead, so the leg installs the tarball a release publishes.
10. **A second instance, with `--second-instance`** (needs `--db postgres`): after the first Strapi is healthy, a second `strapi start` from the same build, with the same secrets, on the same database and another port, without the seed. Its URL is passed to the check script as `BASE_URL_B`. For checks that need two instances, such as races between them: `pnpm compat plugins/content-tree --strapi 5.60.0 --db postgres --second-instance --smoke plugins/content-tree/compat/race.mjs`. In CI, a `compat.json` leg sets the same with `"secondInstance": true` and `"smoke": "compat/race.mjs"`.

The Strapi log for each leg is written to `--log-dir`, and its last lines are printed when the leg fails.

## Tests

- `pnpm --filter @thinklogicinc/test-utils run test`: unit tests for the runner's logic
- `pnpm --filter @thinklogicinc/test-utils run test:integration`: the Postgres helper against Docker (naming, image, per-worker databases, injection-safe names, removal on stop)
