# MongoDB log store for Job Runs

Stores the log lines of [Job Runs](https://github.com/ThinklogicInc/strapi-widgets/tree/main/plugins/job-runs#readme) runs in MongoDB, or in Azure Cosmos DB for MongoDB (vCore), instead of your Strapi database. Run records stay where `runStore` puts them (by default, the Strapi database).

Use it when jobs log a lot and you'd rather keep that volume out of the Strapi database.

## Requirements

- `@thinklogicinc/strapi-plugin-job-runs` 0.9.0 or later
- Node.js 22, 24 or 26
- One of:
  - **MongoDB 7.0 or later** (standalone, replica set or sharded; tested on 7.0, 8.0 and 9.0). MongoDB 8.0 itself refuses to start on Linux kernels 6.19 to 7.0.13; use kernel 7.0.14 or later, or MongoDB 7.0 or 9.0 ([MongoDB's 8.0 release notes](https://www.mongodb.com/docs/manual/release-notes/8.0/)).
  - **Azure Cosmos DB for MongoDB (vCore)**. Its RU-based API ("Azure Cosmos DB for MongoDB (RU)") isn't supported.

One runtime dependency: MongoDB's official Node.js driver, `mongodb` 7.x.

**Versions:** this provider's major version always matches Job Runs' major version. Use provider 1.x with Job Runs 1.x, 2.x with 2.x, and so on; every Job Runs major comes with a provider release of the same major, even when the provider didn't change. Minor and patch versions are independent. Before 1.0, use the latest 0.x of both.

## Install

```bash
npm install @thinklogicinc/strapi-provider-job-runs-logs-mongodb
```

## Configure

```ts
// config/plugins.ts
export default ({ env }) => ({
  "job-runs": {
    config: {
      logStore: {
        provider: "@thinklogicinc/strapi-provider-job-runs-logs-mongodb",
        providerOptions: {
          uri: env("JOB_RUNS_MONGO_URI"),
          database: "job_runs",
        },
      },
    },
  },
});
```

Strapi connects at startup. If the server can't be reached, the credentials are wrong or the options are invalid, Strapi stops with an error naming the provider. The error never contains the connection string or its password.

| Option | Default | Description |
|---|---|---|
| `uri` | (required) | Connection string, `mongodb://…` or `mongodb+srv://…`. It holds credentials, so **read it from an environment variable**. It's never logged or shown in the admin. |
| `database` | (required) | Database name: 1 to 63 letters, digits, `_` or `-`. |
| `collection` | `job_runs_log_entries` | Collection for the log lines. |
| `createIndexes` | `true` | Create the two indexes at startup if they're missing. Set `false` if the app's database user can't create indexes, and create them yourself (below). |
| `clientOptions` | `{}` | Passed to the driver's `MongoClient`: TLS files, pool size, timeouts and so on. Settings in `uri` apply too. Defaults set by the provider: `appName: "job-runs"`, `serverSelectionTimeoutMS: 10000`. |

### Indexes

The store needs two indexes. It creates them at startup when they're missing (matched by their keys, so indexes you created under other names count):

```js
db.job_runs_log_entries.createIndex({ runId: 1, seq: 1 }, { unique: true, name: "runId_seq" })
db.job_runs_log_entries.createIndex({ timestamp: 1 }, { name: "timestamp" })
```

The first one must be **unique**: Strapi won't start if an index on `{ runId: 1, seq: 1 }` exists without it. With `createIndexes: false`, a missing index is reported as a warning at startup instead.

### Database user

Give the app a user limited to the log database:

- `readWrite` on that database
- `createIndex` too, unless you set `createIndexes: false` and create the indexes yourself

## How it behaves

- **Retention:** old lines are deleted by Job Runs' maintenance job, using the plugin's `retention` settings. The same applies to the lines of runs that retention deletes. The provider doesn't use a MongoDB TTL index.
- **Shared:** every Strapi instance that points at the same database and collection sees the same logs.
- **Health:** the plugin's settings page shows whether the server answers and the collection can be read.
- **Batches aren't transactions.** The plugin saves a run's lines in batches. If a batch hits a line that already exists (same run and sequence number, which the plugin never sends on purpose), the save fails and the lines before it in that batch stay saved.
- **Context is stored as a document.** Log context keys are kept as they are, including keys with `.` or `$`.
- **Switching stores doesn't move old logs.** Lines saved before the switch stay in the previous store.
- **Size:** about 250 bytes per typical line (a short message and ~200 bytes of context), and about 3.7 KB per line at Job Runs' default caps (~4 KB of context), compressed storage and indexes together. Deleted lines free space for new ones; the collection's files don't shrink unless you run `compact`. Measured on MongoDB 8.0 with 2.5 million lines: reading a page of a run's lines took about 2 ms.

## Security

- **Use TLS in production:** a `mongodb+srv://` URI, or `tls=true` in the URI. Azure Cosmos DB for MongoDB (vCore) requires TLS.
- **Credentials come only from the URI or `clientOptions.auth`.** Neither is logged, returned by the plugin's admin API or shown in the admin. The provider also removes them from every error message it produces.
- **Typed queries only.** Run IDs, levels, sources and page cursors are checked before any query is built, so a value can never become a query operator.
- **Log lines may contain personal data.** Keep retention as short as you can, and restrict who can read the database.

## Tested versions

| Server | Versions |
|---|---|
| MongoDB | 7.0, 8.0, 9.0 |
| Azure Cosmos DB for MongoDB (vCore) | Tested against DocumentDB Local 1.2 (its open-source engine) |

## Issues, security and contributing

- **Bugs, questions and feature requests:** open an issue at
  https://github.com/ThinklogicInc/strapi-widgets/issues and start the title with
  `[job-runs-logs-mongodb]`.
- **Security problems:** please **don't** open a public issue. Report them privately, as described in
  Job Runs' [security policy](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/SECURITY.md).
- **Pull requests:** we don't accept them; please describe changes in an issue instead.

## License

[MIT](LICENSE)
