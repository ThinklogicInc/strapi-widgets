/**
 * The public types for job authors (spec §5, §6), exported from the plugin's server entry:
 *
 *   import type { JobDefinition } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server"
 *
 * They're declared here, not imported from the provider kit, which stays private until 1.0
 * (roadmap v0.2.0). The kit's types are the same unions; the runner passes these values to the
 * stores, so the compiler catches any drift between the two.
 */
/**
 * `will-retry` is **reserved** (from 1.0.0): no run has it yet. From 1.2.0 it marks a run that failed
 * in a way the job expects its next run to fix. Handle it now (treat it like `failed`), so its
 * arrival isn't a breaking change.
 */
export type RunStatus =
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'interrupted'
  | 'will-retry';
export type RunTrigger = 'schedule' | 'manual' | 'boot' | 'api';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface JobContext<TData extends Record<string, unknown> = Record<string, unknown>> {
  /** The run's ID (a ULID). */
  readonly runId: string;
  readonly trigger: RunTrigger;
  /**
   * Aborted when `timeoutMs` is reached (the reason is an error named `TimeoutError`), or when a
   * singleton job's lock is lost (`LockLostError`). Whichever happens first is the reason.
   */
  readonly signal: AbortSignal;
  /** Writes to `strapi.log`, with sensitive values removed from `context`. */
  readonly log: Record<LogLevel, (message: string, context?: Record<string, unknown>) => void>;
  /** Shallow-merged into the run's `data`, which is saved when the run ends. */
  setData(patch: Partial<TData>): void;
  /** One line for list views; newlines are replaced and it's cut to 255 characters. */
  setSummary(text: string): void;
  /** Marks the run as skipped, with the reason as its summary. The job should then return. */
  skip(reason: string): void;
}

export interface JobDefinition<TData extends Record<string, unknown> = Record<string, unknown>> {
  /** Lowercase kebab-case, at most 100 characters. */
  name: string;
  description?: string;
  /** A cron expression. Jobs without one only run when started from code. */
  schedule?: string;
  /**
   * At most one run of this job at a time across every instance sharing the lock backend
   * (`config.lock`). A run that can't take the lock isn't started and isn't recorded.
   */
  singleton?: boolean;
  /** `"skip"` (default): a second run of this job in the same process is refused. */
  overlap?: 'skip' | 'allow';
  /** Aborts `ctx.signal` when reached, and the run is recorded as failed. */
  timeoutMs?: number;
  /** Save the error's stack trace with a failed run. Off by default. */
  captureStack?: boolean;
  /**
   * How long this job's runs are kept, replacing `config.retention` for it (spec §10): runs older
   * than `days`, or beyond the newest `maxRuns` finished runs, are deleted by maintenance.
   */
  retention?: { days?: number; maxRuns?: number };
  run(ctx: JobContext<TData>): Promise<void>;
}

export interface StartOptions {
  trigger: RunTrigger;
  /** The admin user ID, for manual runs. */
  triggeredBy?: number | null;
}

/**
 * Why a run wasn't started: `running` (already running in this process, `overlap: "skip"`),
 * `locked` (a singleton job's lock is held elsewhere), `lock-capacity` (the lock provider's own
 * limit, e.g. `postgres-advisory`'s `maxConnections`).
 */
export type NotStartedReason = 'running' | 'locked' | 'lock-capacity';

export interface RunOutcome {
  runId: string;
  status: RunStatus;
  /** What the job threw, or the `TimeoutError`; absent when the run didn't fail. */
  error?: unknown;
}

/*
 * Each branch of the two results names the other branch's own fields as optional `never`. That
 * changes nothing for strict apps, but it lets `!result.ran` (and `result.ran`) narrow without
 * `strictNullChecks`, which Strapi's generated tsconfig doesn't turn on: there, a plain
 * discriminated union only narrows on `result.ran === false` (pilot 1, before 1.0).
 */
export type StartResult =
  | {
      ran: false;
      reason: NotStartedReason;
      /** For `running`: the run in progress in this process (from v0.6.0), when known. */
      runId?: string;
      done?: never;
    }
  | { ran: true; runId: string; done: Promise<RunOutcome>; reason?: never };

export type RunResult =
  | { ran: false; reason: NotStartedReason; runId?: string; status?: never }
  | { ran: true; runId: string; status: RunStatus; reason?: never };

/** `strapi.plugin("job-runs").service("registry")` */
export interface JobRegistry {
  register<TData extends Record<string, unknown> = Record<string, unknown>>(
    job: JobDefinition<TData>
  ): void;
  get(name: string): JobDefinition | undefined;
  list(): JobDefinition[];
}

/** `strapi.plugin("job-runs").service("runner")` */
export interface JobRunner {
  /** Starts the job and returns once its run is recorded; `done` settles when the job does. */
  start(name: string, options: StartOptions): Promise<StartResult>;
  /** Starts the job and waits for it. Throws what the job threw, or its `TimeoutError`. */
  run(name: string, options: StartOptions): Promise<RunResult>;
  /**
   * Runs maintenance now (spec §10.2): the `job-runs:maintenance` job, as a recorded run. Useful
   * where cron is off on every instance. `{ ran: false }` when maintenance is already running.
   */
  runMaintenance(options?: { triggeredBy?: number | null }): Promise<RunResult>;
}

/**
 * Run lifecycle event types (spec §19.2). v0.2.0 emits `failed`, `succeeded` and `timed-out`; the
 * others arrive with maintenance, shutdown and notifications (v0.5.0).
 */
export type JobRunEventType =
  | 'job-runs.run.failed'
  | 'job-runs.run.recovered'
  | 'job-runs.run.abandoned'
  | 'job-runs.run.interrupted'
  | 'job-runs.run.timed-out'
  | 'job-runs.run.succeeded'
  | 'job-runs.notification.test';

export interface JobRunEventData {
  runId: string;
  jobName: string;
  status: RunStatus;
  trigger: RunTrigger;
  instance: string;
  /** ISO 8601, from this instance's clock. */
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  summary: string | null;
  /** With sensitive values removed; a stack only when the job sets `captureStack`. */
  error: { name: string; message: string; stack?: string } | null;
  /** Failed runs in a row for this job, this run included (0 for a success; at most 100). */
  consecutiveFailures: number;
  /** A link to the run in the Strapi admin; `null` until the admin UI exists (v0.7.0). */
  adminUrl: string | null;
}

/**
 * A CloudEvents 1.0 event, emitted on `strapi.eventHub` with its `type` as the event name:
 *
 *   strapi.eventHub.on("job-runs.run.failed", (event: JobRunEvent) => { … })
 *
 * Frozen at 1.0: new types and optional `data` fields may arrive in minor releases; ignore
 * fields you don't recognise.
 */
export interface JobRunEvent {
  specversion: '1.0';
  /** A ULID, unique per event. */
  id: string;
  /** `strapi://<app name>/job-runs`; configurable from v0.5.0 (`notifications.source`). */
  source: string;
  type: JobRunEventType;
  /** The job name. */
  subject: string;
  /** ISO 8601. */
  time: string;
  datacontenttype: 'application/json';
  /** CloudEvents extension attribute: the version of `data`. */
  jobrunsdataversion: '1';
  data: JobRunEventData;
}
