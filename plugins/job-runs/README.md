# Job Runs for Strapi

Track every run of your Strapi background jobs: status, timing, custom data, and the logs written while each job ran. Browse it all in the Strapi admin.


**Contents:** [Overview](#overview) · [Configuration](#configuration) · [Moving from Strapi cron](#moving-from-strapi-cron) · [Gotchas](#gotchas) · [Issues, security and contributing](#issues-security-and-contributing) · [License](#license)

---

## Overview

### What it does

- **Runs any server task as a tracked job:** scheduled cron tasks, boot tasks, webhook handlers, or anything you start from code.
- **Records every run:** status, trigger, start and finish times, duration, the instance that ran it, a one-line summary, your own JSON data, and an error summary with sensitive values removed.
- **Keeps its own copy of each run's logs**, whether your app sends its console output to a log service, a file, or nowhere.
- **Singleton jobs:** when several instances of your app run the same job, it runs on only one of them at a time (needs Postgres).
- **Admin UI:** see jobs, run history, data and logs, and start a run by hand, controlled by Strapi admin permissions.
- **Pluggable storage:** run history and logs live in your Strapi database by default. Logs can be sent to another store (for example MongoDB) through providers.
- **Notifications, opt-in:** you choose exactly which jobs and which events (failed, recovered, abandoned and so on) notify you, and through which channels. Nothing is sent until you add a rule. Delivery is reliable: notifications are queued in the database and retried, even across restarts and multiple instances. Email and Slack notifiers are planned, and **you can write your own notifier** for any other channel in a few dozen lines.
- **Run events for your own code:** every run outcome is also emitted on `strapi.eventHub` as a CloudEvents 1.0 event.
- **No telemetry.** The plugin collects nothing about you or your app.

### What it doesn't do

- It doesn't replace your logging pipeline. It keeps a copy of each run's logs and leaves your app's logging as it is.
- It doesn't capture plain `console.log` output from third-party libraries.
- It isn't a distributed job queue with retries and backoff. Use a queue such as BullMQ for that.

### Screenshots

![The Jobs page: every registered job with its schedule in words, its last run, status and duration. Singleton jobs and the plugin's own maintenance job are marked.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/job-runs/docs/images/jobs-list.png)

![A job's page: its schedule, timeout, overlap and retention, its runs newest first with their status, trigger and instance, and a Run now button.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/job-runs/docs/images/job-runs.png)

![A run's page: its times, trigger, instance and summary, and its log lines with their level and source.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/job-runs/docs/images/run-detail.png)

![The settings page: the stores and the lock with their health, the run and log limits, retention, the maintenance schedule and this instance.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/job-runs/docs/images/settings.png)

![The Jobs page's banners: history for this instance only, cron disabled on this instance, and singleton jobs not protected.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/job-runs/docs/images/banners.png)

### Requirements

| | Supported |
|---|---|
| Strapi | 5.60.0 or later (5.x) |
| Node.js | 22, 24 or 26 (and what your Strapi version supports) |
| Database | **Postgres** is fully supported. **SQLite** works, but singleton jobs then run without a lock (a warning is logged). **MySQL/MariaDB** isn't tested yet; planned after 1.0. |

### Tested versions

Every release is installed from its packed tarball into a fresh Strapi app and checked on:

| Strapi | Node.js | Database |
|---|---|---|
| 5.60.0 | 22, 24, 26 | SQLite |
| 5.60.0 | 24 | PostgreSQL |
| 5.60.0 | 24 | PostgreSQL, with the MongoDB log store (MongoDB 9.0) |
| 5.65.0 | 22, 26 | SQLite |
| 5.65.0 | 24 | PostgreSQL |
| 5.65.0 | 24 | PostgreSQL, with the MongoDB log store (MongoDB 9.0) |

The PostgreSQL checks include singleton jobs, and the 5.65.0 PostgreSQL check also runs the admin pages in a browser. Other Strapi 5 versions from 5.60.0 on are expected to work; please report an issue if one doesn't.

### Feature availability

| Feature | Available from |
|---|---|
| Job registry, runner, Strapi cron scheduling, run history in the Strapi database | 0.2.0 |
| Run events on `strapi.eventHub` (CloudEvents 1.0) | 0.2.0 |
| Singleton jobs (Postgres advisory locks) | 0.3.0 |
| Log capture (`ctx.log`, `strapi.log`, `captureLog`) | 0.4.0 |
| Retention, abandoned-run detection, safe shutdown | 0.5.0 |
| Notification delivery (queue and retries), built-in `log` notifier, custom notifier contract (experimental) | 0.5.0 |
| Admin API and permissions | 0.6.0 |
| Admin UI: jobs, runs, logs | 0.7.0 |
| Admin UI: "Run now", live refresh, settings page | 0.8.0 |
| MongoDB log store, pino and Winston adapters | 0.9.0 |
| A structured `info` line for each run that starts | 1.0.0 |
| Public release on npm and the Strapi Marketplace | 1.0.0 |
| Email and Slack notifiers; the notifier contract becomes stable | 1.1.0 |

### Install

```bash
npm install @thinklogicinc/strapi-plugin-job-runs
```

### Quick start

**1. Enable the plugin** in `config/plugins.ts`:

```ts
export default ({ env }) => ({
  "job-runs": {
    enabled: true,
    config: {}, // all options have defaults; see Configuration
  },
});
```

**2. Register a job** in `src/index.ts` (`register` or `bootstrap`):

```ts
export default {
  register({ strapi }) {
    strapi.plugin("job-runs").service("registry").register({
      name: "nightly-report",        // lowercase kebab-case, unique
      schedule: "0 0 2 * * *",       // cron expression (seconds field optional)
      singleton: true,               // run on one instance at a time (from 0.3.0)
      async run(ctx) {
        ctx.log.info("Building report");
        const rows = await buildReport({ signal: ctx.signal });
        ctx.setData({ rows });
        ctx.setSummary(`${rows} rows`);
      },
    });
  },
};
```

**3. Turn on Strapi cron** on the instances that should run scheduled jobs (`config/server.ts`):

```ts
cron: { enabled: env.bool("CRON_ENABLED", false) },
```

**4. Grant permissions** in **Settings → Administration panel → Roles**: **Read job runs** to see history, and **Trigger jobs and maintenance** to start runs by hand.

You can also run a job from any server code:

```ts
const result = await strapi.plugin("job-runs").service("runner").run("nightly-report", { trigger: "api" });
// { ran: true, runId, status } or { ran: false, reason: "running" | "locked" | "lock-capacity" }
```

- `run()` waits for the job. **If the run fails, it throws:** the job's own error, or a `TimeoutError` when `timeoutMs` was reached.
- `start()` returns as soon as the run is recorded: `{ ran: true, runId, done }`, where `done` resolves to `{ runId, status, error? }` and never rejects.
- Check `result.ran`: when it's `false`, `result.reason` says why. This narrows the type in any app, with or without `strictNullChecks` (from 1.0.0; before, a non-strict app had to write `result.ran === false`).
- Both throw for a job name that isn't registered, or a `trigger` that isn't `"schedule"`, `"manual"`, `"boot"` or `"api"`. For manual runs, pass the admin user's ID as `triggeredBy`.

**TypeScript:** the types for jobs and services come from the server entry:

```ts
import type { JobDefinition, JobRegistry, JobRunner } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

const job: JobDefinition<{ rows: number }> = { name: "nightly-report", async run(ctx) { ctx.setData({ rows: 1 }); } };
(strapi.plugin("job-runs").service("registry") as JobRegistry).register(job);
```

### Job definition

| Option | Type | Default | Description |
|---|---|---|---|
| `name` | string | — (required) | Lowercase kebab-case (`^[a-z0-9]+(-[a-z0-9]+)*$`), at most 100 characters, unique. The `job-runs:` prefix is reserved. |
| `description` | string | — | Shown in the admin |
| `schedule` | cron expression | — | Leave it out for jobs you only start from code or the admin. An invalid expression throws when the job is registered. |
| `singleton` | boolean | `false` | At most one run at a time across all instances (Postgres). From 0.3.0. |
| `overlap` | `"skip"` \| `"allow"` | `"skip"` | Whether a new run may start while the same job is still running **on the same instance** |
| `timeoutMs` | integer | — | Aborts `ctx.signal` after this many milliseconds (at most 2,147,483,647). The run is recorded as `failed` with a `TimeoutError`, even if the job then finishes. |
| `captureStack` | boolean | `false` | Save error stack traces. They include absolute file paths on your server, and admins with the `read` permission see them; see [Gotchas](#gotchas). |
| `retention` | `{ days?, maxRuns? }` | the plugin defaults | Per-job retention, replacing `config.retention` for this job. From 0.5.0. |
| `run(ctx)` | async function | — (required) | The work |

**A run fails only when `run()` throws** (or times out, or loses its lock). A job that catches its own errors and only logs them is recorded as `succeeded`, which is common in tasks written for Strapi cron. Let errors through when nothing useful happened, and record partial failures as data, so the run list shows them:

```ts
async run(ctx) {
  const { written, failed } = await syncRecords({ signal: ctx.signal });
  ctx.setData({ written, failed });
  ctx.setSummary(`${written} written, ${failed} failed`);
  if (failed > 0) ctx.log.warn(`${failed} records failed`, { failed });
  if (written === 0 && failed > 0) throw new Error(`All ${failed} records failed`); // the run fails
},
```

**`register()` throws** when a definition is invalid: a bad or duplicate name, a wrong type, an unknown option, or an option your installed version doesn't support yet (for example, `singleton` before 0.3.0). A job never runs without an option it asked for.

**The job context (`ctx`):**

| Member | Description |
|---|---|
| `ctx.runId` | The run's ID (a sortable ULID string) |
| `ctx.trigger` | `"schedule"`, `"manual"`, `"boot"` or `"api"` |
| `ctx.signal` | `AbortSignal`, aborted on timeout, on shutdown, or if a singleton lock is lost. **Your job should check it.** On timeout, `ctx.signal.reason` is an error named `TimeoutError`; when a singleton job's lock is lost, it's a `LockLostError`. Whichever happens first is the reason, and the run is recorded as `failed` with it. |
| `ctx.log.debug/info/warn/error(message, context?)` | Saves the line with the run (from 0.4.0; see [Run logs](#run-logs)) and writes it to `strapi.log` as `[job-runs] <job> <runId>: <message>`. Sensitive values are removed from `context`. |
| `ctx.setData(patch)` | Shallow-merges a plain object into the run's data, saved when the run ends. Sensitive values are removed; data larger than `maxDataBytes` is replaced by `{ _jobRuns: { dataTooLarge: { bytes, maxBytes } } }`. The `_jobRuns` key is reserved. |
| `ctx.setSummary(text)` | One-line summary shown in run lists (newlines become spaces; at most 255 characters) |
| `ctx.skip(reason)` | Marks the run as `skipped` (for example, "no new orders"); then return from the job |

### Run logs

Each run keeps its own copy of the lines logged while it ran (from 0.4.0), saved through the log store.

> **Only three sources are captured:** `ctx.log`, `strapi.log`, and your own logger **if you connect it** (with an adapter or `captureLog`, below). If your app logs through its own pino or Winston instance and you don't connect it, its runs' logs stay nearly empty. Plain `console.*` output is never captured.


- **`ctx.log` lines** are saved with the run, numbered in order, and still written to `strapi.log`.
- **`strapi.log` lines** written while the job runs, by the job or by any code it calls (other plugins, services, timers it started), are saved too, with `source: "strapi"`. Lines logged outside any run aren't. A `ctx.log` line is saved once, not again through `strapi.log`. Sensitive metadata is removed, and stack traces are cut unless the job sets `captureStack`.
- **Batches:** lines are saved every `logBatch.intervalMs` or `logBatch.size` lines, and once more when the run ends, before its final record. Saving is best-effort, like run records.
- **Limits:** at most `logLimits.maxEntriesPerRun` lines per run. A longer message is cut to `maxMessageBytes` and ends with "…". A larger `context` is replaced by `{ _jobRuns: { contextTooLarge: { bytes, maxBytes } } }`. Lines over the limit, or in a batch that couldn't be saved, are counted in the run's data as `_jobRuns.droppedLogLines`.
- **Lines logged after the run ended** (for example, from a timer the job left running) aren't saved with it; they still reach `strapi.log`.
- **Your own logger** (pino, Winston, or anything else that isn't `strapi.log`) can feed the run's logs with `captureLog(level, message, context?)`. It does nothing outside a run and never throws, so it's safe to call from inside a logger. It accepts the usual level names (`trace` and `fatal` too), and the lines are saved with `source: "host-logger"`. Don't call it for `strapi.log` lines: they're captured already.
- **`getCurrentRun()`** tells any code whether it runs inside a job run, however deeply nested: `{ runId, jobName }`, or `null`.

```ts
import { captureLog, getCurrentRun } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

const run = getCurrentRun(); // { runId, jobName } inside a run, otherwise null
captureLog("warn", "retrying upload", { attempt: 2 }); // saved with the current run, if any
```

**pino and Winston adapters** (from 0.9.0) connect your own logger once, instead of calling `captureLog` yourself. They need no extra package: the plugin doesn't depend on either logger. Lines logged inside a run are saved with `source: "host-logger"`, with sensitive values removed and stack traces cut unless the job sets `captureStack` (also inside an `err` object). Lines logged outside a run only go where they always went.

```ts
import pino from "pino";
import winston from "winston";
import { jobRunsPinoStream, jobRunsWinstonTransport } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

// pino: add the stream beside your usual destination.
const logger = pino(pino.multistream([{ stream: process.stdout }, { stream: jobRunsPinoStream() }]));

// Winston: add the transport to your logger.
const appLogger = winston.createLogger({ transports: [new winston.transports.Console(), jobRunsWinstonTransport()] });
```

- **pino:** use `jobRunsPinoStream()` as a destination or in `pino.multistream`, **not** in `pino.transport({ target })`. Transports run in a worker thread, where no run is in scope, so nothing would be captured. If your logger sets `messageKey`, pass the same one: `jobRunsPinoStream({ messageKey: "message" })`. pino's own levels are mapped (`trace` becomes `debug`, `fatal` becomes `error`); custom numeric levels are skipped.
- **Winston:** for your own Winston loggers only. Don't add it to `strapi.log`, which is captured already.
- **Only lines your logger lets through reach the adapter.** Set the logger's level at or below the plugin's `minLogLevel` if you want its debug lines saved.
- **Give every stream in `pino.multistream` a `level`.** A stream without one defaults to `info`, so with a logger at `debug`, debug lines silently stop reaching that stream.

**Pretty output in development.** `pino-pretty` is often set as a transport when no destination is given; passing a multistream as the destination turns that off. Add a pretty stream to the multistream instead (`pino-pretty` as a stream, not a transport):

```ts
import pino from "pino";
import pretty from "pino-pretty";
import { jobRunsPinoStream } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

const level = process.env.LOG_LEVEL ?? "info";
const output = process.env.NODE_ENV === "development" ? pretty({ colorize: true }) : process.stdout;

export const logger = pino(
  { level },
  pino.multistream([
    { level, stream: output },
    { level, stream: jobRunsPinoStream() },
  ]),
);
```

**A shared logging package** (one your apps all use to create their logger) often takes a single `destination` and turns its own pretty output off once one is passed. Either build the multistream in the app, as above, and pass it as the destination, or give the package a generic option for extra destinations (for example `extraStreams: [{ stream: jobRunsPinoStream() }]`) that it adds to its own multistream, with the logger's level on each. Don't make the shared package depend on job-runs.

### Admin pages

From 0.7.0, **Job Runs** in the admin's main menu (for admins with "Read job runs") opens these pages:

- **Jobs:** every registered job with its schedule in words, its latest run, status and duration. Singleton jobs and the plugin's own maintenance job are marked.
- **A job:** its settings (schedule, timeout, overlap, retention) and its runs, newest first, filtered by status, 20 a page. From 0.8.0, **Run now** starts it (for admins with "Trigger jobs and maintenance"), and the newest runs refresh every 5 seconds, so runs started anywhere appear on their own.
- **A run:** its status, times, trigger (with the admin's name for runs started from the admin), instance, summary and error; its log lines, filtered by level and source, 100 at a time; and its data. From 0.8.0, a run in progress refreshes every 5 seconds, with its new log lines, until it finishes.
- **Settings** (from 0.8.0; in Strapi's Settings menu under *Job Runs*, and linked from the jobs page): the configuration in effect, read-only: the stores and the lock with their health, how many locks this instance holds, the run and log limits, retention and the maintenance schedule. Provider options never appear: they can hold connection strings and tokens. **Run maintenance** runs the maintenance job now, after a confirmation.

Lists show relative times, with the exact time on hover; the run page shows exact times in your browser's timezone with the UTC offset. Banners say when history is for this instance only (an instance-scoped store such as SQLite), when cron is off on this instance, and when singleton jobs aren't protected (the `none` lock). Log messages, data and errors are shown as plain text, never as HTML. Auto-refresh pauses while the page is hidden (another tab, or the window minimised) and catches up when you come back. Buttons you don't have the permission for are hidden; the server checks the permission on every action too.

### Maintenance

From 0.5.0, the plugin's own singleton job `job-runs:maintenance` runs on `maintenance.schedule` (hourly) on instances with cron on. It shows up with your jobs and keeps its own history for a week. Each pass:

- deletes runs past their retention (the job's own `retention`, or `config.retention`), with their log lines, in batches; running runs are never deleted
- deletes leftover log lines older than the longest `days` plus one day (only when every retention rule has `days`)
- deletes delivered notifications after `notifications.delivery.retentionDays` (7) and dead ones after 30 days
- finds runs with no heartbeat for `abandoned.afterIntervals` heartbeats, judged by the database's clock: each is reported once, with an `AbandonedError` and a `job-runs.run.abandoned` event, and with `abandoned.markFailed` it's set to `failed`.

Run it yourself with `strapi.plugin("job-runs").service("runner").runMaintenance()`, for example where cron is off on every instance. It's recorded like any run.

### Shutdown

When Strapi stops (SIGTERM or SIGINT, for example a redeploy), the plugin, from 0.5.0:

1. stops scheduling runs, and refuses to start new ones
2. aborts `ctx.signal` on every running job, with an error named `ShutdownError`
3. waits up to `shutdownGraceMs` (20 s) for them to stop
4. saves their log lines, and records them as `interrupted`, including any job still going
5. releases their locks, and emits `job-runs.run.interrupted` for each.

Jobs that check `ctx.signal` stop cleanly; the others are cut off when Strapi exits.

**Run statuses:** `running`, `succeeded`, `failed`, `skipped`, `interrupted` (stopped by a shutdown). The admin also flags runs as *abandoned* (no heartbeat) and *did not stop after timeout*. `will-retry` is **reserved** (in the `RunStatus` type from 1.0.0): no run has it before 1.2.0, which adds a way for a job to say it failed but its next run will fix it. If your code switches over statuses, treat `will-retry` like `failed` now.

### Scheduling

- A job with a `schedule` runs on Strapi cron, as a task named `job-runs:<name>`, with trigger `"schedule"`. Expressions have 5, 6 (with seconds) or 7 fields.
- **An invalid `schedule` throws when the job is registered**, on every instance, whether or not cron is enabled there.
- **Schedules from environment variables:** a typo in the variable now stops startup on every instance, where Strapi cron ignored the task. That's safer, but plan for it: fall back for an unset or blank variable, and let a bad value fail the deploy.

  ```ts
  const ruleFromEnv = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

  registry.register({ name: "batch-sync", schedule: ruleFromEnv("BATCH_SYNC_CRON", "0 */10 * * * *"), async run(ctx) { /* … */ } });
  ```
- Jobs registered in your `register()` are scheduled when the plugin starts; jobs registered later (in `bootstrap()` or afterwards) are scheduled straight away.
- **Only instances with `server.cron.enabled: true` run scheduled jobs.** Elsewhere the plugin logs that cron is disabled, and jobs can still be started from code. If the setting is missing, the plugin follows Strapi and treats cron as enabled.

### Run events

Every finished run also goes out on `strapi.eventHub` as a [CloudEvents 1.0](https://cloudevents.io) event, with the event type as its name:

```ts
import type { JobRunEvent } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

strapi.eventHub.on("job-runs.run.failed", async (event: JobRunEvent) => {
  // event.subject is the job name; event.data has runId, status, error, consecutiveFailures, …
});
```

| Event | When |
|---|---|
| `job-runs.run.succeeded` | A run succeeded |
| `job-runs.run.failed` | A run failed, timed-out runs included |
| `job-runs.run.timed-out` | `timeoutMs` was reached; the job may still be running |
| `job-runs.run.abandoned` | Maintenance found a running run with no heartbeat (once per run; from 0.5.0) |
| `job-runs.run.interrupted` | Shutdown stopped a run (from 0.5.0) |
| `job-runs.run.recovered` | A run succeeded after the job's previous run failed (from 0.5.0) |

- `data` holds the run: `runId`, `jobName`, `status`, `trigger`, `instance`, `startedAt`, `finishedAt`, `durationMs`, `summary`, `error` (sensitive values removed), `consecutiveFailures` (from 0.5.0 kept per job in the database: failed runs in a row, this one included, at most 100) and `adminUrl` (`null` until the admin UI arrives).
- Events are emitted **without waiting** for your listeners, and a listener that throws is logged without affecting the run. Don't rely on their order.
- `skipped` runs and refused starts emit nothing.
- The event model is frozen at 1.0. New event types and new `data` fields may arrive in minor versions, so ignore fields you don't know.
- Events go only to code in your app. Strapi's webhooks don't send them.

**A log line for each run that starts (from 1.0.0).** Every run that starts writes one `info` line to `strapi.log`, so monitoring that reads logs can check that a job ran (for example "no `nightly-report` start in the last 25 hours"):

```text
[job-runs] nightly-report 01JF3X8Q9V2C4N6R8T0W2Y4A6C: started (schedule)
```

Its structured fields are under one key, `jobRuns`: `{ event: "run.started", jobName, runId, trigger, instance }`. In JSON log output, query those rather than the text. A start that's refused (the lock is held elsewhere, or the job is already running) writes no `info` line. Prefer run history or the `job-runs.run.failed` event for alerts; this line is for log-based monitoring you already have. The message and the fields are frozen at 1.0.

### Monitoring

How to notice a job that fails or goes quiet, best first:

- **Notifications** (from 0.5.0): a rule on `job-runs.run.failed` and `job-runs.run.abandoned` for the jobs you care about. See [Notifications](#notifications).
- **Your own listener** on the [run events](#run-events), for example to send a metric or call your alerting service.
- **Run history:** the admin pages, or your own query on the run store, for "no `succeeded` run of `nightly-report` in 25 hours".
- **Log-based monitoring you already have:** the run-start `info` line above (from 1.0.0). Alert on a missing start, not on a missing "lock acquired" line: a singleton that doesn't get the lock writes no `info` line on that instance, by design.

If your app already logs its own line per tick and alerts on it, keep that line as the first thing `run()` does until your monitoring reads one of the above.

---

## Configuration

All options are set under `config` in `config/plugins.ts`. **The whole config is checked at startup.** An invalid value stops Strapi with a message naming the option. An option from a later version (see [Feature availability](#feature-availability)) is rejected as unknown until your installed version supports it.

| Option | Default | Description |
|---|---|---|
| `runStore` | `{ provider: "strapi-db" }` | Where run records are stored |
| `logStore` | `{ provider: "strapi-db" }` | Where log lines are stored |
| `lock` | `{ provider: "auto" }` | Singleton lock provider: `auto` means `postgres-advisory` on Postgres, otherwise `none` |
| `lock.providerOptions` | `{ mode: "transaction", maxConnections: 2, keepAliveMs: 10000 }` | Postgres lock settings; see [Singleton locking](#singleton-locking) |
| `minLogLevel` | `"info"` | Lowest level saved with a run: `debug`, `info`, `warn` or `error`. `strapi.log`'s own output isn't affected. |
| `retention` | `{ days: 30, maxRuns: 500 }` | Delete runs older than `days` or beyond `maxRuns` per job, whichever comes first. `{}` keeps everything. Running runs are never deleted. |
| `logLimits` | `{ maxEntriesPerRun: 1000, maxMessageBytes: 2048, maxContextBytes: 4096 }` | Caps that stop one runaway job from filling the store. You can set only some keys. |
| `maxDataBytes` | `16384` | Maximum size of a run's `data` once serialized (1,024 to 10,485,760) |
| `logBatch` | `{ intervalMs: 2000, size: 50 }` | How often buffered log lines are saved: every `intervalMs`, or every `size` lines. You can set only some keys. |
| `heartbeatIntervalMs` | `30000` | How often a running job records that it's alive (at least 1000) |
| `abandoned` | `{ afterIntervals: 3, markFailed: false }` | When a run with no heartbeat counts as abandoned, and whether to mark it `failed` |
| `timeoutGraceMs` | `30000` | After a timeout, how long before a still-running job is flagged |
| `shutdownGraceMs` | `20000` | How long running jobs get to stop when Strapi shuts down (0 to 600,000). Jobs still going afterwards are recorded as `interrupted`. |
| `storeTimeoutMs` | `5000` | Timeout for each storage call (at least 100). A slow or failing store is logged and skipped; the job keeps running. |
| `redactKeys` | `[]` | Extra key names to remove from data, errors and log context. The built-ins are `password`, `secret`, `token`, `authorization`, `cookie` and API keys. A key is removed when it **contains** one of them, ignoring case, `-` and `_` (`accessToken`, `DB_PASSWORD`). |
| `redact` | — | Optional function `(value, path) => value`, called for every value left after `redactKeys` (and for error messages). If it throws, the value is removed. |
| `maintenance` | `{ schedule: "0 0 * * * *" }` | When the `job-runs:maintenance` job runs retention and the abandoned-run check (hourly, on instances with cron on) |
| `notifications` | off | Notifiers, routing rules and delivery settings (from 0.5.0). **Opt-in:** nothing is sent until you add a rule naming the events and jobs you care about. See [Notifications](#notifications). |

### Storage providers

```ts
"job-runs": {
  config: {
    runStore: { provider: "strapi-db" },
    logStore: {
      provider: "@thinklogicinc/strapi-provider-job-runs-logs-mongodb", // from 0.9.0
      providerOptions: { uri: env("JOB_RUNS_MONGO_URI"), database: "job_runs" },
    },
  },
}
```

- `strapi-db` (built in) stores data in two tables in your Strapi database: `job_runs_runs` and `job_runs_log_entries`. From 0.5.0 two more tables are always in the Strapi database, whatever stores you choose: `job_runs_notifications` (the notification outbox) and `job_runs_job_state` (each job's last outcome and failure streak).
- Add-on providers are separate packages, referenced by package name and resolved from your app's root. A provider that can't be loaded or fails to start stops Strapi with an error naming it.
- **MongoDB log store (from 0.9.0):** `@thinklogicinc/strapi-provider-job-runs-logs-mongodb` stores log lines in MongoDB 7.0 or later, or in Azure Cosmos DB for MongoDB (vCore); run records stay in `runStore`. Install it next to the plugin, with the same major version as the plugin. Its own README lists the options, the two indexes it needs and the database user's permissions.
- On SQLite, the history belongs to that one app instance, and the plugin logs a warning saying so at startup.
- **Keep provider secrets in environment variables.** The plugin never logs them or shows them in the admin.

### Sizing

Log lines take most of the space; the run table stays small (about 400 bytes per run). Measured per stored log line, data and indexes together (job-runs 0.9.0):

| Log line | SQLite | Postgres | MongoDB log store |
|---|---|---|---|
| Typical: a short message, ~200 bytes of context | ~350 bytes | ~480 bytes | ~250 bytes (compressed) |
| At the default caps: ~4 KB of context | | ~5.8 KB | ~3.7 KB (compressed) |

So with the default retention (the last 500 runs of each job, for up to 30 days), a job logging 200 typical lines per run keeps about 50 MB on Postgres. A job that hits the caps on every line of every run (1,000 lines with 4 KB of context each) keeps about 2.9 GB. If your jobs log that much, lower `logLimits.maxContextBytes`, `logLimits.maxEntriesPerRun` or the job's `retention`, or move logs to the MongoDB log store.

**Frequent jobs need their own retention.** The default keeps 500 runs per job: about 20 days for an hourly job, but only about 3.5 days for a job every 10 minutes (144 runs a day). Set `retention` on such a job, for example `{ days: 14, maxRuns: 2500 }`; keep the default for the rest.

Reading stays fast at volume: with 2.5 million stored lines, every admin page's query took a few milliseconds, and paging through a 100,000-line run costs the same at page 50 as at page 1.

### Singleton locking

A job with `singleton: true` runs on at most one instance at a time, across every instance that shares the lock backend. With the default `lock: { provider: "auto" }`, that's Postgres advisory locks when Strapi runs on Postgres. On other databases it's `none`: singleton jobs then run without a lock, and a warning is logged.

```ts
"job-runs": {
  config: {
    lock: {
      provider: "auto", // or "postgres-advisory", "none", or a lock provider package
      providerOptions: { mode: "transaction", maxConnections: 2, keepAliveMs: 10000 },
    },
  },
}
```

| `mode` | How it works | Use when |
|---|---|---|
| `"transaction"` (default) | One database transaction per running singleton job. Runs beyond `maxConnections` are refused with `lock-capacity`. | Default. **Required behind PgBouncer in transaction-pooling mode.** |
| `"session"` | One dedicated connection holds the locks for all singleton jobs (`maxConnections` doesn't apply). If that connection fails, every running singleton job loses its lock. | Many singleton jobs and a **direct** Postgres connection or session pooling. **Never behind PgBouncer in transaction-pooling mode:** locks can leak, or two instances can both run the job, without any error. |

How a singleton job behaves:
- **Lock held elsewhere:** the run isn't started and **isn't recorded**. `start()` and `run()` return `{ ran: false, reason: "locked" }` (for a job already running on this instance, `{ ran: false, reason: "running", runId }` names the run in progress), and a debug line is logged. With `lock-capacity` (the provider's own limit, such as `maxConnections`), the reason is `"lock-capacity"` and a warning is logged.
- **Lock backend failing:** if the lock provider throws, or doesn't answer within `storeTimeoutMs`, `start()` and `run()` throw and the job doesn't run. A singleton job never runs without its lock.
- **Lock lost while running** (for example, the database connection drops, or a keep-alive probe gets no answer within `keepAliveMs`): `ctx.signal` is aborted with a `LockLostError`, and the run is recorded as `failed`.
- **The lock is held until the job really stops,** even after its timeout, and released after the run's final record is saved.
- **Startup warnings:** one when singleton jobs run with the `none` lock (no protection across instances), one when `maxConnections` is more than half of the database pool, and one for any jobs whose lock keys collide in the backend (Postgres hashes keys to 32-bit numbers), which would then never run at the same time.

<!-- sync:notifier-config: keep this section in step with the notifier contract and configuration. Update it whenever either changes. -->
### Notifications

> Available from **0.5.0** with the built-in `log` notifier. The email and Slack notifiers arrive in **1.1.0**. The notifier contract is **experimental until 1.1.0**, so these options may still change before then.

Notifications are **opt-in**. You define named **notifiers** (where messages go), then **rules** that say exactly which events, for which jobs, go to which notifiers. Nothing is sent without a matching rule.

```ts
// config/plugins.ts
export default ({ env }) => ({
  "job-runs": {
    enabled: true,
    config: {
      notifications: {
        enabled: true,
        notifiers: {
          // Built in: writes notifications to strapi.log. Handy for development.
          "dev-log": { provider: "log" },

          // Email through your Strapi Email plugin setup (from 1.1.0)
          "ops-email": {
            provider: "@thinklogicinc/strapi-provider-job-runs-notifier-email",
            providerOptions: { to: ["ops@example.com"] },
          },

          // Slack incoming webhook (from 1.1.0). The URL is a secret: keep it in the environment.
          "ops-slack": {
            provider: "@thinklogicinc/strapi-provider-job-runs-notifier-slack",
            providerOptions: { webhookUrl: env("SLACK_WEBHOOK_URL") },
            maxConcurrency: 1,
            sendTimeoutMs: 5000,
          },

          // Any custom notifier, referenced by package name. Its options are entirely its own.
          // "on-call": { provider: "my-company-pager-notifier", providerOptions: { /* … */ } },
        },
        rules: [
          {
            name: "nightly-failures",
            events: ["job-runs.run.failed", "job-runs.run.recovered"],
            jobs: ["nightly-report", "search-reindex"],
            notifiers: ["ops-email", "ops-slack"],
            // policy: "on-change" (default): one message when a job starts failing, one when it recovers
          },
          {
            name: "anything-abandoned",
            events: ["job-runs.run.abandoned"],
            jobs: "*", // every job, chosen deliberately
            notifiers: ["ops-slack"],
            policy: "every",
          },
        ],
      },
    },
  },
});
```

**Options**

| Option | Default | Description |
|---|---|---|
| `notifications.enabled` | `false` | Master switch. On with no rules still sends nothing. |
| `notifications.notifiers.<name>.provider` | — (required) | `"log"`, or the package name of a notifier |
| `notifications.notifiers.<name>.providerOptions` | — | **Defined by each notifier**; see that notifier's own README. Never logged or shown in the admin. |
| `notifications.notifiers.<name>.maxConcurrency` | `2` | Most messages this notifier sends at once |
| `notifications.notifiers.<name>.sendTimeoutMs` | `10000` | Time allowed for one send |
| `notifications.rules[].name` | — (required) | Shown in logs and error messages |
| `notifications.rules[].events` | — (required) | Event types, listed by name. No wildcard. |
| `notifications.rules[].jobs` | — (required) | Job names, or `"*"` for every job |
| `notifications.rules[].notifiers` | — (required) | Names from `notifications.notifiers` |
| `notifications.rules[].policy` | `"on-change"` | `"on-change"`: a failure only when the job starts failing, a recovery only when it was failing. `"every"`: every matching event. |
| `notifications.delivery` | `{ maxAttempts: 8, backoff: { initialMs: 5000, maxMs: 3600000 }, retentionDays: 7 }` | Retries and how long delivered notifications are kept |
| `notifications.dispatch` | `true` | Set to `false` on instances that should never send notifications themselves |
| `notifications.source` | `"strapi://<app name>/job-runs"` | The `source` field of each event |

**Event types:** `job-runs.run.failed`, `job-runs.run.recovered`, `job-runs.run.abandoned`, `job-runs.run.interrupted`, `job-runs.run.timed-out`, `job-runs.run.succeeded` (noisy; use with care).

**Mistakes are caught at startup:** a rule without `events` or `jobs`, an unknown event type, or an unknown notifier name stops Strapi with a message naming the rule.

<!-- /sync:notifier-config -->

<!-- sync:custom-notifier: keep this section in step with the notifier contract. Update it whenever NotifierModule, Notifier, Notification, SendContext or the error fields change. -->
### Writing a custom notifier

A notifier is a package (or a local module) whose default export has `init()` and, optionally, `validateOptions()`. It only answers "how do I deliver this one notification?": the plugin decides what to send and when, stores it, retries it, makes sure one instance sends it, enforces timeouts and concurrency, and removes sensitive values first. The contract is **experimental until 1.1.0**.

```ts
import type { NotifierModule } from "@thinklogicinc/job-runs-provider-kit"; // types only, from 1.0

type Options = { endpoint: string; token: string };

const myChat: NotifierModule<Options> = {
  // Runs at startup: throw to stop Strapi with a clear message. Never repeat the token.
  validateOptions(raw) {
    const o = raw as Partial<Options>;
    if (!o?.endpoint?.startsWith("https://")) throw new Error("endpoint must be an https URL");
    if (!o.token) throw new Error("token is required");
    return o as Options;
  },
  init(options) {
    return {
      async send(n, { signal }) {
        const res = await fetch(options.endpoint, {
          method: "POST",
          signal, // aborted at sendTimeoutMs
          headers: { "content-type": "application/json", authorization: `Bearer ${options.token}`, "idempotency-key": n.id },
          body: JSON.stringify({ title: n.text.title, text: n.text.body, link: n.text.url }),
        });
        if (!res.ok) {
          const retryable = res.status >= 500 || res.status === 429;
          throw Object.assign(new Error(`myChat responded ${res.status}`), { retryable });
        }
      },
    };
  },
};

export default myChat;
```

Then reference it by package name: `notifiers: { "team-chat": { provider: "my-chat-notifier", providerOptions: { endpoint: env("CHAT_URL"), token: env("CHAT_TOKEN") } } }`.

- **Each notification** has an `id` that stays the same across retries (use it as an idempotency key), the full `event`, the `notifier` and `rule` names, and ready-made `text` (`title`, `body`, `url`).
- **Returning means delivered.** Throwing means not delivered: any error is retried with backoff unless it has `retryable: false`; `retryAfterMs` asks for at least that long before the next attempt; after `delivery.maxAttempts` the notification is marked dead and logged.
- **Delivery is at-least-once:** `send` can be called again for a notification after a crash, so make it idempotent where the target allows.
- **Your options stay yours:** the plugin passes `providerOptions` only to `validateOptions` and `init`, never logs or stores them, and hides any option value your error messages repeat.

<!-- /sync:custom-notifier -->

### Permissions

| Permission | Allows |
|---|---|
| Read job runs | Seeing jobs, runs, data, logs and the settings page |
| Trigger jobs and maintenance | "Run now" and "Run maintenance" |

The admin pages use an admin-only API under `/job-runs` (from 0.6.0), behind these two permissions. It's internal to the plugin and may change between versions; nothing is exposed on the Content API.

---

## Moving from Strapi cron

Apps on Strapi cron usually have a task file, a home-made advisory lock, a log line per tick for monitoring and a `CRON_ENABLED` switch per instance. **[Moving from Strapi cron](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/docs/moving-from-strapi-cron.md)** maps each of those to Job Runs, step by step, with the decisions to make per app and the tests to add. In short:

- `server.cron.tasks` entries become `registry.register({ name, schedule, run })` calls; the advisory-lock helper becomes `singleton: true`.
- Before porting, list every result each service can return and decide which are skips, failures and successes: a task that swallows its errors is recorded as `succeeded`.
- Pass `ctx.signal` down; that's usually most of the work.
- **To keep a way back, don't disable the plugin** (that drops its tables and history). Keep it enabled and switch job registration and `cron.tasks` from one flag per environment. Every flip is a deploy in which old and new lock keys don't exclude each other, so one tick may run twice.

---

## Gotchas

- **Disabling or uninstalling the plugin deletes its history.** Strapi drops database tables that nothing registers any more when it next starts (tested on SQLite and Postgres). Export your run history first if you need it, and don't use `enabled: false` as a temporary off switch: see [Moving from Strapi cron](#moving-from-strapi-cron) for one that keeps the history. Switching storage providers is safe: the plugin always keeps its tables, and old history stays where it was. It isn't moved to the new store.
- **After installing or upgrading, start one instance first.** Strapi updates the database schema when it starts, and two instances doing that at once can crash one of them. Most platforms restart it and it then starts fine, but starting one instance first avoids the error.
- **Cron must be enabled per instance.** Scheduled jobs only run on instances with `server.cron.enabled: true`. Elsewhere, jobs still appear in the admin and "Run now" still works. If cron is off on every instance, retention never runs automatically; use "Run maintenance".
- **Singleton guarantees "at most one at a time", not "exactly once".** If the instance holding the lock crashes, that scheduled tick is missed.
- **Singleton locking needs Postgres.** On other databases, singleton jobs run without a lock, and a warning is logged at startup.
- **Size your database pool.** In `transaction` mode, each running singleton job uses one connection from Strapi's pool, up to `maxConnections` (default 2); further singleton runs are refused with `lock-capacity` rather than starving Strapi. Keep the pool comfortably bigger: with Strapi's default `pool.max` of 10 and `maxConnections: 2`, 8 connections stay free. A warning is logged when `maxConnections` is more than half of `pool.max`. In `session` mode, one connection is used however many singleton jobs run.
- **Idle-timeout settings on managed Postgres:** `keepAliveMs` must be shorter than any `idle_in_transaction_session_timeout` or `idle_session_timeout` on your server. Otherwise the server can end a lock early.
- **Don't use `mode: "session"` behind PgBouncer transaction pooling.** Locks can silently stop working there. Use the default `transaction` mode.
- **Timeouts only work if the job cooperates.** `timeoutMs` aborts `ctx.signal`, but a job that ignores it keeps running. A singleton job keeps its lock until it really stops, and the admin flags it.
- **A slow job doesn't pile up by default.** With `overlap: "skip"`, a scheduled tick is skipped while the same job is still running on that instance. Set `overlap: "allow"` for jobs that are safe to run in parallel.
- **Only some logs are captured:** `ctx.log`, `strapi.log`, and your own logger if you connect it with `captureLog` or an adapter. Plain `console.*` output isn't captured. Each run stores at most 1,000 lines by default, and the run's data records how many were dropped.
- **Sensitive values:** keys containing a built-in name or one of your `redactKeys` are removed from data, errors and log context before saving. Matching is deliberately broad, so a harmless key like `tokenCount` is removed too; rename it if you need it. Values under other keys are kept, so never put secrets into job output on purpose. Error messages are saved, so use `redact` if your errors can contain secrets. Stack traces are only saved with `captureStack: true`, and then as written: with absolute file paths on your server (folder layout, sometimes a user name). Admins with the `read` permission see them on the run's page, so turn it on only for jobs where that's acceptable.
- **Deleted history doesn't shrink your database.** Retention deletes old runs and lines, and new ones reuse the space, so the store levels off at its retention size. The database files don't get smaller unless you reclaim the space yourself (`VACUUM` on SQLite, `VACUUM FULL` on Postgres, `compact` on MongoDB).
- **Run history is best-effort.** If the store is down or slower than `storeTimeoutMs`, the plugin logs a warning and the job still runs. That run's record may then be missing or incomplete.
- **Shutdown grace must fit your platform.** Keep `shutdownGraceMs` shorter than your host's termination grace period (for example, Azure Container Apps defaults to 30 s). Otherwise in-flight runs may not be marked `interrupted`.
- **pnpm warns about the `react-intl` peer.** The plugin's admin uses Strapi admin's own `react-intl` (6.x), which isn't a dependency of your app, so pnpm may fill the peer with another package's newer copy and print an "unmet peer" warning. It's harmless: the admin shares one `react-intl` context, and the plugin works.
- **Add-on providers run with full access to your app.** Install only providers you trust.
- **Notifications are opt-in (from 0.5.0).** Turning notifications on isn't enough. Each rule must list the events it wants by name (there's no "all events" wildcard) and the jobs it covers. `"*"` covers every job, but only if you write it. Recovery messages are only sent if you list the `recovered` event. By default, a rule sends a failure message only when a job *starts* failing, not on every failed run, unless you set `policy: "every"`.

---

## Issues, security and contributing

- **Bugs, questions and feature requests:** open an issue at
  https://github.com/ThinklogicInc/strapi-widgets/issues and start the title with
  `[job-runs]`.
- **Security problems:** please **don't** open a public issue. Report them privately through
  GitHub's private vulnerability reporting, as described in the
  [security policy](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/SECURITY.md).
- **Pull requests:** we don't accept them. The public repository is a read-only mirror of our
  internal repository, updated with each release; please describe changes in an issue instead.
  The [contributing guide](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/CONTRIBUTING.md) explains why, and how to build the plugin yourself.

## License

[MIT](LICENSE)
