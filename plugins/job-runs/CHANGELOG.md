# @thinklogicinc/strapi-plugin-job-runs

## 1.0.0

### Major Changes

- Every run that starts now writes one `info` line to `strapi.log`, `[job-runs] <job> <runId>: started (<trigger>)`, with its structured fields under `jobRuns` (`event`, `jobName`, `runId`, `trigger`, `instance`), for monitoring that reads logs. The published type declarations are now one file per entry point and no longer import `@thinklogicinc/job-runs-provider-kit`, which adopters don't install. `StartResult` and `RunResult` now narrow on `!result.ran` in apps without `strictNullChecks` (Strapi's default), and `RunStatus` reserves `will-retry` for 1.2.0: no run has it yet, so treat it like `failed`.

### Patch Changes

- The admin's empty jobs list links to the README's Quick start, and a run with no saved log lines says which logs are captured (`ctx.log`, `strapi.log` and a logger you connected), with a link to the README. The README adds monitoring, pino recipes, a "Moving from Strapi cron" guide and screenshots.

## 1.0.0-rc.0

### Major Changes

- Every run that starts now writes one `info` line to `strapi.log`, `[job-runs] <job> <runId>: started (<trigger>)`, with its structured fields under `jobRuns` (`event`, `jobName`, `runId`, `trigger`, `instance`), for monitoring that reads logs. The published type declarations are now one file per entry point and no longer import `@thinklogicinc/job-runs-provider-kit`, which adopters don't install. `StartResult` and `RunResult` now narrow on `!result.ran` in apps without `strictNullChecks` (Strapi's default), and `RunStatus` reserves `will-retry` for 1.2.0: no run has it yet, so treat it like `failed`.

### Patch Changes

- The admin's empty jobs list links to the README's Quick start, and a run with no saved log lines says which logs are captured (`ctx.log`, `strapi.log` and a logger you connected), with a link to the README. The README adds monitoring, pino recipes, a "Moving from Strapi cron" guide and screenshots.

## 0.9.0

### Minor Changes

- Admin: the jobs list's "N jobs" counts only your app's jobs, not the plugin's own (such as `job-runs:maintenance`), and "No jobs yet." now shows whenever your app has registered no job, above the plugin's jobs, which are still listed. The hint's code is set in monospace. On a job's page, paging and filtering the runs keep the current rows on screen, with a small loader beside the paging buttons, until the next ones arrive.
- The built-in `strapi-db` log store reports its health, so the settings page shows it instead of "Not reported". The README now says that stack traces saved with `captureStack` include absolute file paths on your server, which admins with the `read` permission can see.
- A MongoDB log store, released with this version as its own package, `@thinklogicinc/strapi-provider-job-runs-logs-mongodb` 0.9.0: run logs in MongoDB 7.0 or later, or in Azure Cosmos DB for MongoDB (vCore), with run records staying in your Strapi database. See the README's "Storage providers" section.
- pino and Winston adapters: `jobRunsPinoStream()` (a pino destination, on its own or in `pino.multistream`) and `jobRunsWinstonTransport()` (for your own Winston loggers) save the lines your logger writes during a run with that run, like `captureLog`. They need no extra package. `captureLog` now also cuts the stack inside an error in the context (such as `{ err }`) unless the job sets `captureStack`, and saves a context that ends up empty as no context.

### Patch Changes

- `postgres-advisory` in `session` mode sends one query at a time on its lock connection, so node-postgres no longer warns that `client.query()` was called while another query was running, and the plugin keeps working with pg 9, which removes that queue. The lock connection is also returned to the pool only once its last query has finished.

## 0.8.1

### Patch Changes

- Accessibility fixes on a run's page, found by automated checks. The error panel, the "N log lines weren't saved" notice and the "data wasn't saved" notice no longer show a close button that had no name and did nothing; they look as before but can't be closed, and the error panel is no longer announced as an alert when the page opens (it's read with the rest of the page). WARN in the log viewer is now dark text instead of orange, which was too faint to read on white; ERROR stays red.
- Admin changes from the UI review decisions: the run page shows the full run ID as its first fact (the header still shows it shortened, with a copy button); the "N log lines weren't saved" notice sits above the log table instead of below it; the "Plugin job" badge on the jobs list explains itself in a tooltip ("Registered by the Job Runs plugin."); and a manual-only job's settings line reads "Schedule: manual only" (the jobs list's Schedule column still shows "— (manual only)"). The Singleton badge is no longer taller than the other badges.
- Admin fixes from the UI review: an abandoned run's page no longer says "Updating every 5 s" and polls forever (a run that didn't stop after its timeout still refreshes); counts and limits shown in the admin have thousands separators ("Logs (1,000)", log limits, log batch size, dropped log lines, the abandoned tooltip's minutes); the "Run maintenance" confirmation shows its warning icon; and the settings page shortens the host name to 24 characters, with the full name in a tooltip and a copy button, as the run page does.
- Admin wording now matches the design: the "cron is disabled" banner says "Run now" still works; the "Abandoned" and "Didn't stop after timeout" tooltips say how long and when; the dropped log lines notice names the line limit, and an empty log viewer names the saved log level.

## 0.8.0

### Minor Changes

- Admin actions and a settings page. "Run now" on a job's page starts it, and "Run maintenance" on the settings page runs the maintenance job after a confirmation; both need the "Trigger jobs and maintenance" permission and say why when a run can't start. A job's newest runs, and a run in progress with its new log lines, refresh every 5 seconds while the page is visible. The read-only settings page (Settings → Job Runs → Configuration, also linked from the jobs page) shows the stores and the lock with their health, how many locks this instance holds, the run and log limits, retention and the maintenance schedule; provider options never appear.

## 0.7.0

The first release to the Azure Artifacts feed: everything built from 0.1.0 to 0.7.0.

### Minor Changes

- First version: the plugin loads in Strapi 5.60 or later (Node.js 22 to 26), adds a **Job Runs** menu item for roles with the new "Read job runs" permission, and registers the "Trigger jobs and maintenance" permission. It has no public (Content API) routes.
- Jobs and run history. Register jobs with `strapi.plugin("job-runs").service("registry").register(...)`, run them on Strapi cron (`schedule`, on instances with `server.cron.enabled`) or from code with the `runner` service (`run()` and `start()`), and every run is recorded in two new tables in your Strapi database: status, trigger, timing, summary, data and a safe copy of any error.

  - Job options: `schedule`, `overlap` (`"skip"` by default: no second copy of a job on one instance), `timeoutMs` (aborts `ctx.signal`; the run fails with a `TimeoutError`), `captureStack`. An invalid definition or schedule throws when the job is registered.
  - The job context: `ctx.setData`, `ctx.setSummary`, `ctx.skip`, `ctx.signal`, and `ctx.log`, which writes to `strapi.log` and is saved with the run (see Run logs).
  - Sensitive values are removed from saved data and errors: keys containing `password`, `secret`, `token`, `authorization`, `cookie` or an API key name, plus your `redactKeys`, and an optional `redact` function.
  - Run events `job-runs.run.succeeded`, `.failed` and `.timed-out` on `strapi.eventHub`, as CloudEvents 1.0.
  - Storage is best-effort: a slow or failing store is logged and never breaks a job. New options: `runStore`, `logStore`, `heartbeatIntervalMs`, `storeTimeoutMs`, `maxDataBytes`, `redactKeys`, `redact`. Unknown options stop Strapi at startup.
  - TypeScript types for jobs, services and events are exported from `@thinklogicinc/strapi-plugin-job-runs/strapi-server`.
  - **Disabling the plugin deletes its tables and history** when Strapi next starts.
- Singleton jobs. A job registered with `singleton: true` runs on at most one instance at a time, across every instance that shares the lock backend.

  - New option `lock` (default `{ provider: "auto" }`): Postgres advisory locks when Strapi runs on Postgres, otherwise `none` (singleton jobs run without a lock, and a warning is logged). `postgres-advisory` has two modes: `transaction` (default; one pooled transaction per running singleton job, capped by `maxConnections`, works behind PgBouncer transaction pooling) and `session` (one connection for every lock; not for PgBouncer transaction pooling). A keep-alive probe every `keepAliveMs` keeps locks alive through server idle timeouts.
  - A run that can't take its lock isn't started and isn't recorded: `start()` and `run()` return `{ ran: false, reason: "locked" }`, or `"lock-capacity"` when `maxConnections` is reached. If the lock backend fails, they throw and the job doesn't run.
  - A lock lost while the job runs aborts `ctx.signal` with a `LockLostError`, and the run is recorded as `failed`. The lock is held until the job really stops, even after its timeout.
  - Startup warnings for singleton jobs on the `none` lock, for a `maxConnections` larger than half of the database pool, and for jobs whose lock keys collide.
- Run logs. Each run now keeps its own copy of the lines logged while it ran, saved through the log store (the `job_runs_log_entries` table by default).

  - `ctx.log` lines are saved with the run and still written to `strapi.log`. Lines written to `strapi.log` during a run, by the job or by any code it calls, are captured too, once each. Lines logged outside a run aren't.
  - `captureLog(level, message, context?)` feeds your own logger's lines into the current run, and `getCurrentRun()` returns `{ runId, jobName }` inside a run (otherwise `null`). Both are exported from `@thinklogicinc/strapi-plugin-job-runs/strapi-server`, and work from CommonJS and ES modules alike.
  - New options: `minLogLevel` (default `"info"`), `logLimits` (1,000 lines per run, 2 KB per message, 4 KB per context) and `logBatch` (saved every 2 seconds or 50 lines). Lines over the limits, or in a batch that couldn't be saved, are counted in the run's data as `_jobRuns.droppedLogLines`. Sensitive values are removed from every saved line's context, and stack traces are kept only with `captureStack`.
  - Fixed: importing types from `@thinklogicinc/strapi-plugin-job-runs/strapi-server` now type-checks in Strapi apps, which compile with `"moduleResolution": "Node"` (the package now has `typesVersions`).
- Maintenance and safe shutdown.

  - History stays bounded: the plugin's own singleton job `job-runs:maintenance` runs hourly (`maintenance.schedule`) on instances with cron on, and deletes runs past their retention with their log lines. Set `retention` (default 30 days or 500 runs per job, whichever comes first) in the config, or per job with the new `retention` job option. Running runs are never deleted. Run it yourself with `runner.runMaintenance()`.
  - Abandoned runs are explained: a running run with no heartbeat for `abandoned.afterIntervals` heartbeats (judged by the database's clock) gets an `AbandonedError` and one `job-runs.run.abandoned` event; with `abandoned.markFailed` it's also set to `failed`.
  - Safe shutdown: when Strapi stops, running jobs are aborted with a `ShutdownError`, get `shutdownGraceMs` (20 s) to stop, have their log lines saved, and are recorded as `interrupted` with a `job-runs.run.interrupted` event, so a redeploy never leaves runs stuck as `running`.
- Notifications, opt-in. Configure named notifiers and rules under `notifications`: nothing is sent unless a rule names its events, its jobs and its notifiers.

  - The built-in `log` notifier writes notifications to `strapi.log`. Notifier packages are loaded at startup, and their options checked there; option values are never logged or stored.
  - Rules route events by name (no wildcard) for listed jobs (or `"*"`), with the policy `on-change` (default: one message when a job starts failing; `recovered` only when listed) or `every`.
  - Notifications go through an outbox in two new tables, `job_runs_notifications` and `job_runs_job_state`. With the built-in `strapi-db` store, a run's result and its notifications are written in one transaction. Every instance with `dispatch: true` sends them: each once in normal operation, again if the sending instance dies, with retries (exponential backoff with jitter, `retryAfterMs`), dead-lettering after `delivery.maxAttempts`, a timeout per send and a concurrency cap per notifier.
  - New events: `job-runs.run.recovered`. `consecutiveFailures` is now kept per job in the database, exact across instances and restarts.
  - Maintenance deletes delivered notifications after `delivery.retentionDays` (7) and dead ones after 30 days.
  - Writing your own notifier: see "Writing a custom notifier" in the README. The contract is experimental until 1.1.0.
- Admin API for the admin pages. Admin-only routes under `/job-runs` list jobs and their runs, show a run with its data and log lines (filtered by level and source), start a run or maintenance, and show the effective settings and the providers' health. Every route needs an admin session and the "Read job runs" or "Trigger jobs and maintenance" permission; nothing is exposed on the Content API, and provider options are never returned. The API is internal to the plugin and may change between versions.

  - `start()` and `run()` now name the run in progress when they refuse a job that's already running on this instance: `{ ran: false, reason: "running", runId }`.
  - New option `timeoutGraceMs` (default 30 s): how long a run may keep going after its timeout before it's flagged.
- Admin pages, read-only. "Job Runs" in the admin menu lists every job with its schedule and latest run; a job's page shows its settings and its runs (filtered by status, 20 a page); a run's page shows its facts, error, log lines (filtered by level and source) and data. Banners say when history is for this instance only, when cron is off and when singleton jobs aren't protected. The pages need the "Read job runs" permission and show only what the admin API returns.
