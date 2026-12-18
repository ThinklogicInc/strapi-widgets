# Provider kit for Job Runs

Contracts and conformance suites for writing your own [Job Runs](https://github.com/ThinklogicInc/strapi-widgets/tree/main/plugins/job-runs#readme) providers: run stores, log stores, locks and notifiers (the notifier contract is **experimental**: it may change in a minor version). A provider is a package whose default export has an `init(options, deps)` method returning the store.

You only need this package to **write** a provider. To use one, install the provider itself.

## Install

```bash
npm install --save-dev @thinklogicinc/job-runs-provider-kit
```

Providers use it as a **dev and types-only dependency**: it adds nothing at runtime, so don't list it in your provider's `dependencies`.

- **Versions:** this package's major version always matches Job Runs' major version. Write a provider for Job Runs 1.x with kit 1.x.
- **Requirements:** Node.js 22, 24 or 26; `@strapi/strapi` 5 (a peer dependency, for the types).
- **ES module only.** Import the types with `import type` from TypeScript; run the conformance suites from your tests (Vitest runs them as ES modules; Jest needs its ES module support turned on).

## Types

```ts
import type { LockProvider, LogStore, ProviderModule, RunStore } from '@thinklogicinc/job-runs-provider-kit';
```

`Run`, `NewRun`, `RunPatch`, `LogEntry`, `Page`, `RetentionPolicy`, `StoreCapabilities`, `LockHandle`, `LockCapacityError` and the rest are exported too, with each method's rules in its doc comment.

## Writing a provider

A provider is a package (or a local module) whose **default export** has `init(options, deps)`. Job Runs loads it by package name, resolved from the app's root, and calls `init` once at startup with the `providerOptions` from the app's config. Here is the outline of a log store:

```ts
// my-log-store/src/index.ts
import type { LogEntry, LogStore, ProviderModule } from '@thinklogicinc/job-runs-provider-kit';

type Options = { url: string; token: string };

const provider: ProviderModule<Options, LogStore> = {
  async init(options, { log }) {
    // Check options here and throw a clear error: Job Runs then stops Strapi, naming the provider.
    // Never repeat option values (tokens, connection strings) in errors or logs.
    if (!options?.url?.startsWith('https://')) throw new Error('url must be an https URL');
    const client = await connect(options.url, options.token);
    log.info('connected'); // `log` is scoped to your provider

    return {
      capabilities: { scope: 'shared', nativeTtl: false },
      async append(entries: LogEntry[]) { /* one batch; reject a duplicate (runId, seq) */ },
      async query(query) { /* ordered by seq, cursor pages */ },
      async deleteByRunIds(runIds) { /* … */ },
      async pruneOlderThan(cutoff) { /* required without nativeTtl; return how many were deleted */ return 0; },
      async healthCheck() { return { ok: true }; },
      async destroy() { await client.close(); },
    };
  },
};

export default provider;
```

Then the app points Job Runs at it, with its secrets from the environment:

```ts
// config/plugins.ts
"job-runs": {
  config: {
    logStore: { provider: "my-log-store", providerOptions: { url: env("LOGS_URL"), token: env("LOGS_TOKEN") } },
  },
},
```

- **Run stores, log stores and locks** each have a contract (`RunStore`, `LogStore`, `LockProvider`), with each method's rules in its doc comment. The plugin wraps every call in its own timeout (`storeTimeoutMs`), and a failing store is logged and skipped, so don't retry forever inside a method.
- **Use typed queries only.** Never build a query from a log line's text or a run's data (injection; for MongoDB, operator injection).
- **Declare a peer dependency on `@thinklogicinc/strapi-plugin-job-runs`** with the major you support (for example `^1.0.0`), and keep this package in `devDependencies`.
- **Pass the conformance suite** (below) against a real backend in your CI before publishing.

The [MongoDB log store](https://github.com/ThinklogicInc/strapi-widgets/tree/main/packages/job-runs-logs-mongodb#readme) is a complete example: options, indexes, health check and conformance tests.

## Conformance suites

Every provider must pass the matching suite against a real backend. Pass your test framework's functions (Vitest or Jest), and a factory that returns a store with no data in it:

```ts
import { afterEach, beforeEach, describe, it } from 'vitest';
import { describeRunStoreContract } from '@thinklogicinc/job-runs-provider-kit/conformance';

describeRunStoreContract({ describe, it, beforeEach, afterEach }, async () => ({
  store: await createMyRunStore(),
  cleanup: async () => deleteMyTestData(),
}));
```

| Suite | Checks |
|---|---|
| `describeRunStoreContract` | capabilities; a cursor it didn't issue rejected with `code: "invalid-cursor"`; `create` sets `startedAt` and `heartbeatAt`, rejects a duplicate `runId`; `update` changes only the patched fields and round-trips JSON; unknown IDs are no-ops; `heartbeat`; `list` newest first with cursor pages; status filter; `latestByJob`; `findStale` (waits about 1.5 s); `prune` by `maxRuns` and `days`, never touching running runs |
| `describeLogStoreContract` | capabilities (`pruneOlderThan` required without native TTL); batches ordered by `seq`; the `sources` filter; a cursor it didn't issue rejected with `code: "invalid-cursor"`; `count()` when present; fields round-tripped; cursor pages; level filter; duplicate (`runId`, `seq`) rejected; `deleteByRunIds`; `pruneOlderThan` |
| `describeLockProviderContract` | capabilities; a free key is acquired with an unfired `lost`; a held key is refused by the other instance and by the same one; release lets the other instance in; racing acquires get exactly one handle; keys are independent; a repeated `release()` never frees someone else's lock; `lost` doesn't fire on release; the lock outlives `ttlMs` (waits about 2 s); `destroy()` frees every key; `keyCollisions()` only names given keys; with `breakConnection`, `lost` fires and (with `releasedOnCrash`) the key is freed |
| `describeNotifierContract` (experimental) | `send()` exists and `healthCheck()` answers `{ ok }`; a notification is delivered (checked with an optional `delivered()`) and not changed; an already-aborted signal makes `send` reject; with `breakTarget()`, failures are `Error`s with a boolean `retryable` and a numeric `retryAfterMs`; with `module`, `validateOptions` rejects `invalidOptions` and never echoes `secret.value`; `destroy()` closes. Use `testNotification()` for samples. |

The lock suite's factory returns **two providers on one backend** (`{ first, second, cleanup? }`), standing in for two app instances; for a database, give each its own connection. Pass `{ breakConnection }` as a third argument to check the `lost` signal (for Postgres: `pg_terminate_backend` on the holding session). Use `testLockKey()` for keys. Lock providers throw `Object.assign(new Error('…'), { code: 'lock-capacity' })` at their own limit: the plugin checks the `code`, so they don't need this package at runtime. The built-in `none` lock is exempt from the suite (it never excludes anyone).

**Helpers** (`@thinklogicinc/job-runs-provider-kit/helpers`, experimental): `notifierError(message, { retryable, retryAfterMs, cause })` builds the error a notifier's `send` throws. The fields are plain properties, so a notifier doesn't need the kit at runtime.

Assertions use `node:assert`, so the suites add no test dependency. Timestamps are compared to the second, because some databases store datetimes without milliseconds.

## How the suites are tested

In the repository, this package's own tests run every suite against small in-memory stores and locks (a suite no store can pass is broken), and check that each suite fails on stores that break one rule of the contract.

## Issues and security

Bugs and questions: [open an issue](https://github.com/ThinklogicInc/strapi-widgets/issues), starting the title with `[job-runs]`. Security problems: don't open a public issue; see [Job Runs' security policy](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/SECURITY.md).

## License

MIT
