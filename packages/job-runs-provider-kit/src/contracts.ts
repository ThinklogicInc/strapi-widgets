import type { Core } from '@strapi/strapi';

import type {
  HealthStatus,
  LogEntry,
  LogLevel,
  LogSource,
  NewRun,
  Page,
  PluginLogger,
  RetentionPolicy,
  Run,
  RunPatch,
  RunStatus,
} from './types.js';

/** The provider contracts (spec §3.2 and §3.4). The lock contract arrived in job-runs v0.3.0. */

export interface ProviderDeps {
  strapi: Core.Strapi;
  /** Scoped logger: never log provider options. */
  log: PluginLogger;
}

/** What a provider package exports (as its default export). */
export interface ProviderModule<TOptions, TProvider> {
  init(options: TOptions, deps: ProviderDeps): TProvider | Promise<TProvider>;
}

export interface StoreCapabilities {
  /** "instance": each app instance has its own data (e.g. a local SQLite file). */
  scope: 'shared' | 'instance';
  /** The store expires old data itself. */
  nativeTtl: boolean;
}

export interface RunListQuery {
  jobName: string;
  status?: RunStatus;
  cursor?: string;
  limit: number;
}

export interface RunStore {
  readonly capabilities: StoreCapabilities;
  /** Sets `startedAt` and `heartbeatAt` from the store's clock. Rejects a `runId` that exists. */
  create(run: NewRun): Promise<void>;
  /** Changes only the fields in the patch. An unknown `runId` is a no-op. */
  update(runId: string, patch: RunPatch): Promise<void>;
  /** Sets `heartbeatAt` from the store's clock. An unknown `runId` is a no-op. */
  heartbeat(runId: string): Promise<void>;
  get(runId: string): Promise<Run | null>;
  /** Newest first (`startedAt`, then `runId`, descending). An invalid cursor rejects with an `InvalidCursorError`. */
  list(query: RunListQuery): Promise<Page<Run>>;
  /** The newest run of each named job; jobs without runs are absent from the map. */
  latestByJob(jobNames: string[]): Promise<Map<string, Run>>;
  /** `running` runs whose heartbeat is older than the threshold, by the store's clock. */
  findStale(thresholdMs: number): Promise<Run[]>;
  /**
   * Deletes finished runs that break the policy, in batches: older than `days`, or beyond the
   * newest `maxRuns` finished runs of their job (`perJob` overrides `defaults`). Never deletes
   * `running` runs.
   */
  prune(policy: RetentionPolicy): Promise<{ deletedRunIds: string[] }>;
  healthCheck?(): Promise<HealthStatus>;
  destroy?(): Promise<void>;
}

export interface LogQuery {
  runId: string;
  levels?: LogLevel[];
  /** Only lines from these sources (job-runs v0.6.0; every store must honour it). */
  sources?: LogSource[];
  cursor?: string;
  limit: number;
}

/**
 * What `RunStore.list` and `LogStore.query` reject with for a cursor they didn't issue (or that
 * was tampered with): an error whose `code` is `"invalid-cursor"`, so the admin API can answer
 * `400` rather than `500` (job-runs v0.6.0).
 */
export interface InvalidCursorError extends Error {
  readonly code: 'invalid-cursor';
}

export interface LogStore {
  readonly capabilities: StoreCapabilities;
  /** Always a batch. Rejects an entry whose (`runId`, `seq`) exists. */
  append(entries: LogEntry[]): Promise<void>;
  /** Ordered by `seq`. An invalid cursor rejects with an `InvalidCursorError`. */
  query(query: LogQuery): Promise<Page<LogEntry>>;
  /** Optional: how many lines a run has (job-runs v0.6.0; the admin shows "Logs (n)"). */
  count?(runId: string): Promise<number>;
  deleteByRunIds(runIds: string[]): Promise<void>;
  /** Required when `capabilities.nativeTtl` is false. Returns the number of entries deleted. */
  pruneOlderThan?(cutoff: Date): Promise<number>;
  healthCheck?(): Promise<HealthStatus>;
  destroy?(): Promise<void>;
}

export interface LockCapabilities {
  /** The backend releases a lock by itself when its holder's connection or process dies. */
  releasedOnCrash: boolean;
}

export interface LockAcquireOptions {
  /**
   * Lease length for backends whose locks expire (Redis, MongoDB). The provider keeps renewing
   * the lease until `release()`, so a lock never expires while its holder is alive; if renewal
   * fails, the provider fires `lost`. Backends without expiry (Postgres advisory locks) ignore it.
   */
  ttlMs: number;
}

export interface LockHandle {
  /** Fires if the lock is lost before `release()`. Never fires after `release()`. */
  readonly lost: AbortSignal;
  /**
   * Releases this handle's lock. Never rejects. Safe to call more than once, and after `lost`
   * fired: a later call never releases a lock that someone else has acquired since.
   */
  release(): Promise<void>;
}

/**
 * The `code` of the error `tryAcquire` throws when the provider's own limit is reached (for
 * example `postgres-advisory`'s `maxConnections`). The runner then returns
 * `{ ran: false, reason: "lock-capacity" }`. A key held elsewhere is not a capacity problem:
 * that returns `null`.
 *
 * The runner recognises the error by its `code`, not its class, so providers create their own:
 * `Object.assign(new Error("…"), { code: "lock-capacity" })`.
 */
export interface LockCapacityError extends Error {
  readonly code: 'lock-capacity';
}

export interface LockProvider {
  readonly capabilities: LockCapabilities;
  /**
   * Takes the lock for `key`, or returns `null` when it's held elsewhere, including by another
   * handle in this process. Throws a `LockCapacityError` when the provider's own limit is
   * reached; any other error means the backend failed, and the job doesn't run.
   */
  tryAcquire(key: string, opts: LockAcquireOptions): Promise<LockHandle | null>;
  /**
   * Optional. Groups of two or more of `keys` that would share one lock in this backend (for
   * example when keys are hashed to 32-bit integers). An empty list when there are none. The
   * registry logs a warning for each group.
   */
  keyCollisions?(keys: string[]): Promise<string[][]>;
  healthCheck?(): Promise<HealthStatus>;
  /** Releases every lock this provider holds and closes its connections. */
  destroy?(): Promise<void>;
}
