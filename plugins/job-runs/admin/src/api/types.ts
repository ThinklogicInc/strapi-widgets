/**
 * The admin API's responses (spec §11), as the admin pages use them. Hand-written copies of the
 * server's `api/present.ts` shapes, because the admin and server bundles are built separately;
 * a sandbox test checks a live response against them (v0.7.0 decision 5).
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
export type LogSource = 'job' | 'strapi' | 'host-logger';

export interface SafeError {
  name: string;
  message: string;
  stack?: string;
}

export interface RunSummary {
  runId: string;
  jobName: string;
  status: RunStatus;
  trigger: RunTrigger;
  triggeredBy: number | null;
  triggeredByName: string | null;
  instance: string;
  startedAt: string;
  finishedAt: string | null;
  heartbeatAt: string;
  timedOutAt: string | null;
  durationMs: number | null;
  summary: string | null;
  error: SafeError | null;
  abandoned: boolean;
  overdueAfterTimeout: boolean;
}

export interface RunDetail extends RunSummary {
  data: Record<string, unknown> | null;
  logCount: number | null;
}

export interface Job {
  name: string;
  description: string | null;
  schedule: string | null;
  singleton: boolean;
  overlap: 'skip' | 'allow';
  timeoutMs: number | null;
  retention: { days?: number; maxRuns?: number } | null;
  internal: boolean;
}

export interface Instance {
  host: string;
  cronEnabled: boolean;
  runStore: { provider: string; scope: 'shared' | 'instance' };
  logStore: { provider: string; scope: 'shared' | 'instance' };
  lock: { provider: string | null };
  unprotectedSingletons: boolean;
}

export interface JobsResponse {
  jobs: Array<Job & { lastRun: RunSummary | null }>;
  instance: Instance;
}

export interface LogLine {
  runId: string;
  seq: number;
  timestamp: string;
  level: LogLevel;
  message: string;
  context: Record<string, unknown> | null;
  source: LogSource;
}

/** A provider's health from its own check; `ok: null` when it has none ("not reported"). */
export interface Health {
  ok: boolean | null;
  detail: string | null;
}

export interface StoreSettings {
  provider: string;
  scope: 'shared' | 'instance';
  capabilities: Record<string, unknown>;
  health: Health;
}

export interface LockSettings {
  /** The resolved provider (`auto` already replaced); `null` before the lock is ready. */
  provider: string | null;
  configured: string;
  capabilities: { releasedOnCrash: boolean } | null;
  health: Health;
  mode: 'session' | 'transaction' | null;
  maxConnections: number | null;
  keepAliveMs: number | null;
  poolMax: number | null;
  /** Locks this instance holds now (v0.8.0); `null` before the lock is ready. */
  held: number | null;
}

export interface RunSettings {
  heartbeatIntervalMs: number;
  storeTimeoutMs: number;
  timeoutGraceMs: number;
  shutdownGraceMs: number;
  maxDataBytes: number;
  retention: { days?: number; maxRuns?: number };
  abandoned: { afterIntervals: number; markFailed: boolean };
  maintenance: { schedule: string };
  redactKeys: string[];
  customRedact: boolean;
}

export interface LogSettings {
  minLogLevel: LogLevel;
  limits: { maxEntriesPerRun: number; maxMessageBytes: number; maxContextBytes: number };
  batch: { intervalMs: number; size: number };
}

/**
 * `GET /settings` (spec §11): built on the server from an allow-list, never with provider options.
 * The settings page shows these fields only. Notifications are shown from v1.1.0 (UI-042).
 */
export interface Settings {
  instance: Instance;
  stores: { run: StoreSettings; log: StoreSettings };
  lock: LockSettings;
  runs: RunSettings;
  logs: LogSettings;
  notifications: Record<string, unknown>;
}
