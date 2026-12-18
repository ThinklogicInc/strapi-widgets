# Moving from Strapi cron to Job Runs

_For developers moving an existing Strapi 5 app's cron tasks to Job Runs 1.x. The [README](../README.md) describes every option; this guide covers the move itself._

Most apps that run several instances already have a home-made version of part of Job Runs: a Postgres advisory lock around each task, a log line per tick for monitoring, a `CRON_ENABLED` switch per instance. Moving to Job Runs replaces that code and adds run history, timeouts, abort on shutdown, retention and the admin pages, without changing how instances are deployed.

**Contents:** [The patterns you'll find](#the-patterns-youll-find) · [Before you port: list every result](#before-you-port-list-every-result) · [Steps](#steps) · [Decisions to make per app](#decisions-to-make-per-app) · [Running alongside Strapi cron, and rolling back](#running-alongside-strapi-cron-and-rolling-back) · [Tests to add in the app](#tests-to-add-in-the-app) · [Effort](#effort)

## The patterns you'll find

| Pattern in the app | Becomes |
|---|---|
| `config/cron-tasks.ts` exported as `server.cron.tasks` | `registry.register({ name, schedule, run })` calls in `src/index.ts`'s `register()` |
| `{ task, options: { rule } }` | `{ name, schedule: rule, run(ctx) }`. `options.tz` has no equivalent yet: set `TZ` for the process |
| A rule read from an environment variable, with a fallback | The same expression in `schedule`. **Difference:** an invalid expression now throws when the job is registered, on every instance, so a typo in the variable stops startup instead of the task silently never running |
| A `withLock(name, task)` helper on `pg_try_advisory_xact_lock` (a fixed key per task) | `singleton: true`, with the default `lock.mode: "transaction"`. Delete the helper and its tests |
| A task that catches its own errors and only logs them | A decision (below): fail the run, or record the problem in `data` |
| A task called directly from `bootstrap()` (a refresh at boot) | `runner.start("<job>", { trigger: "boot" })` |
| A template example task (for example "say hello every Monday") | Delete it |
| `CRON_ENABLED` per instance | Unchanged: Job Runs follows `server.cron.enabled` |

## Before you port: list every result

Services written for Strapi cron often return one "nothing to do" value for several different cases: a failed fetch, an empty answer and "nothing changed" all come back as `null` or `0`, or every upstream failure is counted as neutral. Strapi cron didn't care, because nothing recorded the outcome. Job Runs does, so a straight port turns outages into `skipped` or `succeeded` runs.

Before porting each task, list every result its service can return, and decide for each one:

| The service… | The run should be |
|---|---|
| found nothing to do (no records due, feed unchanged) | `skipped`: `return ctx.skip("Nothing due")` |
| did its work, perhaps with some items failing | `succeeded`, with the tally in `ctx.setData` and `ctx.setSummary` |
| couldn't do its work (the upstream API failed, every item failed, the step that makes the change visible failed) | `failed`: throw |

Change the service so those cases return different values (or throw), then write the job.

## Steps

**1. Install** the plugin and enable it in `config/plugins.ts`:

```bash
npm install @thinklogicinc/strapi-plugin-job-runs
```

```ts
"job-runs": { enabled: true },
```

If your app sets a minimum release age for dependencies (pnpm's `minimumReleaseAge`, for example), a version just published won't install until it's old enough.

**2. Register the jobs** in `register()`, so they're scheduled when the plugin starts. Keep the task bodies in services, as before; the job only adapts them (`ruleFromEnv` stands for your app's own "variable or fallback" helper, if it has one):

```ts
// src/jobs/index.ts, called from register({ strapi })
import type { Core } from "@strapi/strapi";
import type { JobRegistry } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

export function registerJobs(strapi: Core.Strapi) {
  const jobs = strapi.plugin("job-runs").service("registry") as JobRegistry;

  jobs.register({
    name: "batch-sync", // lowercase kebab-case
    description: "Syncs the records checked longest ago",
    schedule: ruleFromEnv("BATCH_SYNC_CRON", "0 */10 * * * *"),
    singleton: true, // replaces the advisory-lock helper
    timeoutMs: 9 * 60_000, // shorter than the interval
    retention: { days: 14, maxRuns: 2500 }, // see "Retention" below
    async run(ctx) {
      const tally = await syncBatch({ signal: ctx.signal });
      if (tally.due === 0) return ctx.skip("Nothing due");
      ctx.setData(tally);
      ctx.setSummary(`${tally.written} written, ${tally.failed} failed`);
      if (tally.written === 0) throw new Error(`All ${tally.failed} records failed`);
    },
  });

  jobs.register({
    name: "feed-refresh",
    description: "Refreshes the stored feed and purges the pages that show it",
    schedule: ruleFromEnv("FEED_REFRESH_CRON", "0 5 * * * *"),
    singleton: true,
    timeoutMs: 5 * 60_000,
    async run(ctx) {
      const changed = await refreshFeed({ signal: ctx.signal }); // throws if the feed can't be fetched
      if (!changed) return ctx.skip("Feed unchanged");
      await purgeFeedPages(); // see "Errors the task swallows"
    },
  });
}
```

**3. Remove the old wiring:** `tasks: cronTasks` from `config/server.ts` and every `config/env/*/server.ts` (keep `enabled`), the cron-tasks file, the lock helper and its tests. If you want a way back, see [Running alongside Strapi cron, and rolling back](#running-alongside-strapi-cron-and-rolling-back) first.

**4. Let long tasks stop.** Pass `ctx.signal` down and check it between units of work (each record of a batch, each page of an API). Without it, `timeoutMs` and shutdown only mark the run: the work goes on, and a singleton keeps its lock until it really ends. This is usually most of the work of a move (see [Effort](#effort)).

**5. Return what the run did.** A task that only logs its tally should return it, so the job can `setData` and `setSummary` it: that's what the admin's run list shows.

**6. Replace direct calls.** Code that calls a task function directly (at boot, from a controller) starts the job instead, so the call is recorded and the singleton lock applies:

```ts
const result = await strapi.plugin("job-runs").service("runner").start("feed-refresh", { trigger: "boot" });
if (!result.ran) strapi.log.debug(`feed-refresh not started: ${result.reason}`);
// "locked" means another instance is already running it: a normal result
```

Keep any throttle the app already has around boot calls (for example "not again within 10 minutes"), and don't await the run in `bootstrap()` if a slow job shouldn't hold up startup.

**7. Connect your app's logger,** or the run logs hold only `ctx.log` and `strapi.log` lines. An app that logs through its own pino or Winston instance gets nearly empty run logs otherwise. With pino, add the stream beside stdout, and give every stream the logger's level:

```ts
import pino from "pino";
import { jobRunsPinoStream } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server";

const level = process.env.LOG_LEVEL ?? "info";
const logger = pino(
  { level },
  pino.multistream([
    { level, stream: process.stdout },
    { level, stream: jobRunsPinoStream() },
  ]),
);
```

The README's [pino section](../README.md#run-logs) covers pretty output in development and shared logging packages.

**8. Grant permissions:** **Read job runs** and **Trigger jobs and maintenance** to the admin roles that should see and start runs.

## Decisions to make per app

**Monitoring that reads a log line per tick.** Apps often log "acquired its lock" on every tick and alert when a job goes quiet. From 1.0.0, Job Runs writes an `info` line with structured fields when a run starts (the README's [run events](../README.md#run-events)), but its text and fields differ from yours, and a singleton that doesn't get the lock writes no `info` line. Until your monitoring reads run history or the new line, **keep the old line, with the old job key, as the first thing `run()` does**, so dashboards and alerts keep working through the move.

**Errors the task swallows.** A task that catches every failure and only logs it is recorded as `succeeded`: a run fails only when `run()` throws. For each job, choose:
- **fail the run** (rethrow, or throw once the batch is done when every item failed): the admin shows it, and notifications can report it;
- **or keep it a success** and record the problem in `data` (`ctx.setData({ purgeFailed: true })`) and with `ctx.log.warn`.

Failing is usually right when nothing useful happened (every item failed, the purge that makes the change visible failed); a partial failure is often better as data.

**Fetch helpers that return errors as values.** A helper that catches every error and returns it (`{ ok: false, error }`) also catches the `AbortError` from `ctx.signal`, so an abort on timeout or shutdown looks like an upstream failure, and the loop carries on. Make such helpers rethrow an abort:

```ts
catch (error) {
  if (signal?.aborted) throw signal.reason; // timeout, shutdown or lost lock: stop here
  return { ok: false, error };
}
```

**Retention.** The default (30 days, 500 runs per job) suits hourly or daily jobs. A job every 10 minutes runs 144 times a day, so 500 runs is about 3.5 days of history: set `retention` on that job (2,500 runs is about 17 days).

**Lock mode.** Keep `transaction` (the default). It's what a home-made `pg_try_advisory_xact_lock` helper already does, it works behind PgBouncer's transaction pooling, and it needs no dedicated connection. Check the pool: `maxConnections` (2) should be at most half of `pool.max`.

**The first deploy.** The old lock keys and Job Runs' keys are different, so during a rolling deploy an old instance and a new one don't exclude each other: one tick may run twice. Fine for idempotent jobs (most are: they mark records before working on them, or refresh a cache). Otherwise deploy with one instance, or with cron off on the new revision until the old one is gone.

**Shutdown.** Keep `shutdownGraceMs` (20 s) shorter than your platform's termination grace period (30 s on Azure Container Apps, for example).

## Running alongside Strapi cron, and rolling back

**Don't use `enabled: false` on the plugin as a rollback switch.** When Strapi starts with the plugin disabled, it drops the plugin's tables, and the run history goes with them (the README's [Gotchas](../README.md#gotchas)). There's no setting that keeps the tables while the plugin is disabled: a disabled plugin's code doesn't run.

Instead, keep the plugin enabled and switch **what schedules the work** from one flag, set per environment:

```ts
// config/server.ts
import cronTasks from "./cron-tasks"; // keep the old tasks until the move is settled

export default ({ env }) => ({
  // …
  cron: {
    enabled: env.bool("CRON_ENABLED", false),
    tasks: env.bool("USE_JOB_RUNS", true) ? {} : cronTasks,
  },
});
```

```ts
// src/index.ts
export default {
  register({ strapi }) {
    if (process.env.USE_JOB_RUNS !== "false") registerJobs(strapi);
  },
};
```

With the flag off, the old tasks run as before and Job Runs registers nothing, but its tables, history and admin pages stay. Read the flag in exactly these two places, so the two schedulers can never both run a task.

**Every flip is a deploy with mixed lock keys.** The old tasks' lock keys and Job Runs' keys don't exclude each other, so while old and new revisions overlap, one tick may run twice ([the first deploy](#decisions-to-make-per-app), above). This applies when you roll back as much as when you move forward.

Once the move is settled, remove the old tasks, the flag and the lock helper.

## Tests to add in the app

- **Registration:** each job registered with the expected name, `singleton`, `timeoutMs` and retention; the schedule read from the environment, with the fallback for an unset or blank variable. (Replaces a test of the cron-tasks object.)
- **Each job's `run`**, with a fake `ctx` (`signal`, `log`, `setData`, `setSummary`, `skip`): it skips when there's nothing to do, records its tally, stops between units once the signal is aborted, and fails or records the failure as decided above. One test per result in your [list of results](#before-you-port-list-every-result).
- **Fetch helpers:** an aborted signal is rethrown, not returned as a failure.
- **Boot and other direct calls:** `runner.start(…, { trigger: "boot" })` is called, and `ran: false` is treated as a normal result.
- **The rollback flag,** if you keep one: with it off, no job is registered and the old tasks are in `cron.tasks`; with it on, the reverse.
- **The monitoring line,** if kept: logged once per run, with the old job key.
- Moved over unchanged: the service tests (for example "the purge is confirmed only after it worked").
- Not needed in the app: singleton behaviour across instances. The plugin's own tests cover it.

Update the app's own docs too: its cron or scheduled-jobs page ("add a cron task" becomes "register a job"), any page that describes a task's lock, and the monitoring query if the log line changes.

## Effort

About a day for two or three jobs, plus review, **if the services already accept an `AbortSignal`**. Most of that is the logger connection and the decisions above; the registrations themselves are short.

Passing `ctx.signal` down is usually the real work. Services written before `AbortSignal` need it threaded through every call that waits (HTTP requests, database batches, loops over records), and every helper that returns errors as values needs to rethrow an abort. Until that's done, timeouts and shutdown only mark the run, so plan for it per service rather than per job.
