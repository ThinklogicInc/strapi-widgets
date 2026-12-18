import type { Core } from '@strapi/strapi';

import type { HealthStatus, PluginLogger, RunStatus, RunTrigger, SafeError } from './types.js';

/**
 * The notifier contract (spec §19.2–19.4, ADR-0014). **Experimental until job-runs 1.1.0**: it
 * may still change before the email and Slack notifiers ship on it.
 *
 * A notifier only answers "how do I deliver this one notification to my channel?". The plugin
 * decides what to send and when, stores pending notifications, retries, makes sure one instance
 * sends each, enforces timeouts and concurrency, and removes sensitive values first.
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
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  summary: string | null;
  /** With sensitive values removed. */
  error: SafeError | null;
  /** Failed runs in a row, this one included. */
  consecutiveFailures: number;
  /** A deep link to the run in the Strapi admin, once the admin UI exists. */
  adminUrl: string | null;
}

/** A run event: a CloudEvents 1.0 JSON object (spec §19.2), frozen at job-runs 1.0. */
export interface JobRunEvent {
  specversion: '1.0';
  /** A ULID, unique per event. */
  id: string;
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

export interface Notification {
  /** A ULID, the same across retries: use it as an idempotency key. */
  id: string;
  event: JobRunEvent;
  /** The notifier's instance name from config, e.g. "ops-slack". */
  notifier: string;
  /** The rule that routed it here. */
  rule: string;
  createdAt: string;
  /** A ready-made plain-text version, so simple notifiers need no formatting code. */
  text: {
    /** e.g. "Job nightly-report failed". */
    title: string;
    /** A few lines: status, duration, summary, error message. */
    body: string;
    url: string | null;
  };
}

export interface SendContext {
  /** Aborted at `sendTimeoutMs`: pass it to `fetch` and similar calls. */
  signal: AbortSignal;
  /** Starts at 1. */
  attempt: number;
}

export interface SendResult {
  /** Stored with the delivery, for support and debugging. */
  providerMessageId?: string;
}

/**
 * What a failed `send` may throw. Any thrown error counts as retryable unless it says
 * `retryable: false`; `retryAfterMs` asks for at least that long before the next attempt. Plain
 * properties, so a notifier needs nothing from this package at runtime.
 */
export interface NotifierErrorFields {
  retryable?: boolean;
  retryAfterMs?: number;
}

export interface Notifier {
  /** Delivers one notification. Returning means delivered; throwing means not delivered. */
  send(notification: Notification, ctx: SendContext): Promise<void | SendResult>;
  healthCheck?(): Promise<HealthStatus>;
  destroy?(): Promise<void>;
}

export interface NotifierDeps {
  strapi: Core.Strapi;
  /** Scoped logger: never log your options. */
  log: PluginLogger;
  /** The instance name from config, e.g. "ops-slack". */
  notifierName: string;
}

/** What a notifier package exports (as its default export). */
export interface NotifierModule<TOptions = unknown> {
  /** Optional. Runs at startup; throw to stop Strapi with a clear message. Never echo secrets. */
  validateOptions?(raw: unknown): TOptions;
  init(options: TOptions, deps: NotifierDeps): Notifier | Promise<Notifier>;
}
