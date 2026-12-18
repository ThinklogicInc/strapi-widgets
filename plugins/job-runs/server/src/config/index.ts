/**
 * Plugin configuration (`config/plugins.ts` → `'job-runs'.config`, spec §14). Options are added
 * with the features that read them; each is checked here by hand (ADR-0008, spike S10). An
 * invalid value stops Strapi at startup with a message naming the key.
 */
export interface StoreConfig {
  /** `strapi-db` (built in) or a package name resolved from the host app (spec §3.1). */
  provider: string;
  /** Passed to the provider's `init()`. Take secrets from environment variables; never logged. */
  providerOptions?: Record<string, unknown>;
}

/**
 * `config.lock` (spec §7): `auto` (default; `postgres-advisory` on Postgres, otherwise `none`),
 * `postgres-advisory`, `none`, or a package name resolved like a store provider.
 */
export interface LockConfig {
  provider: string;
  /** For `postgres-advisory` (and `auto`): see `PostgresAdvisoryOptions`. */
  providerOptions?: Record<string, unknown>;
}

/** `postgres-advisory` options (spec §7, §14). */
export interface PostgresAdvisoryOptions {
  /** `transaction` (default; works behind PgBouncer) or `session` (one dedicated connection). */
  mode: 'transaction' | 'session';
  /** `transaction` mode: the most pool connections lock transactions may hold at once. */
  maxConnections: number;
  /** How often a held lock's connection is probed with `select 1`. */
  keepAliveMs: number;
}

export const POSTGRES_ADVISORY_DEFAULTS: PostgresAdvisoryOptions = {
  mode: 'transaction',
  maxConnections: 2,
  keepAliveMs: 10_000,
};

import {
  NOTIFICATIONS_DEFAULTS,
  type NotificationsConfig,
  validateNotifications,
} from './notifications';

export * from './notifications';

/** The levels a run's log lines can have, lowest first. */
export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevelName = (typeof LOG_LEVELS)[number];

/** Caps that stop one runaway job from filling the log store (spec §8, §14). */
export interface LogLimits {
  /** Lines stored per run; later lines are dropped and counted. */
  maxEntriesPerRun: number;
  /** A longer message is cut to this many UTF-8 bytes, ending with "…". */
  maxMessageBytes: number;
  /** A larger `context` (after sensitive values are removed) is replaced by a marker. */
  maxContextBytes: number;
}

/** How often a run's buffered lines are saved (spec §8). */
export interface LogBatch {
  intervalMs: number;
  size: number;
}

export const LOG_LIMITS_DEFAULTS: LogLimits = {
  maxEntriesPerRun: 1000,
  maxMessageBytes: 2048,
  maxContextBytes: 4096,
};
export const LOG_BATCH_DEFAULTS: LogBatch = { intervalMs: 2000, size: 50 };

const LOG_LIMIT_RANGES: Record<keyof LogLimits, [number, number]> = {
  maxEntriesPerRun: [1, 100_000],
  maxMessageBytes: [256, 65_536],
  maxContextBytes: [256, 1_048_576],
};
const LOG_BATCH_RANGES: Record<keyof LogBatch, [number, number]> = {
  intervalMs: [100, 60_000],
  size: [1, 1000],
};

/** How long runs are kept (spec §10): a run that breaks either rule is deleted by maintenance. */
export interface RetentionRule {
  /** Runs older than this many days. */
  days?: number;
  /** Beyond the newest this many finished runs of each job. */
  maxRuns?: number;
}

/** When a running run with no heartbeat counts as abandoned (spec §10.1). */
export interface AbandonedConfig {
  /** Missed heartbeats before a run is abandoned. */
  afterIntervals: number;
  /** Also mark abandoned runs `failed` (with an `AbandonedError`). */
  markFailed: boolean;
}

export interface MaintenanceConfig {
  /** When `job-runs:maintenance` runs (Strapi cron, on instances with cron enabled). */
  schedule: string;
}

export const RETENTION_DEFAULTS: RetentionRule = { days: 30, maxRuns: 500 };
export const ABANDONED_DEFAULTS: AbandonedConfig = { afterIntervals: 3, markFailed: false };
export const MAINTENANCE_DEFAULTS: MaintenanceConfig = { schedule: '0 0 * * * *' };
export const RETENTION_RANGES: Record<keyof RetentionRule, [number, number]> = {
  days: [1, 3650],
  maxRuns: [1, 1_000_000],
};

/** Replaces a value before it's saved; `path` is the list of keys leading to it (spec §13 A09). */
export type RedactFunction = (value: unknown, path: string[]) => unknown;

export interface JobRunsConfig {
  runStore: StoreConfig;
  logStore: StoreConfig;
  /** Singleton-job locks (spec §7). */
  lock: LockConfig;
  /** How often a running job's heartbeat is saved. */
  heartbeatIntervalMs: number;
  /** Time limit for each store call; a slower or failing call is logged and skipped (spec §6). */
  storeTimeoutMs: number;
  /**
   * How long running jobs get to stop when Strapi shuts down (spec §10.3). Keep it shorter than
   * the platform's termination grace period (30 s on Azure Container Apps).
   */
  shutdownGraceMs: number;
  /** After a run's timeout, how long it may keep running before the admin flags it (spec §12). */
  timeoutGraceMs: number;
  /** Size limit for a run's `data` after serialization; a larger value is replaced by a marker. */
  maxDataBytes: number;
  /** Added to the built-in list of sensitive keys. */
  redactKeys: string[];
  /** Lowest level saved with a run (spec §8). `strapi.log`'s own output isn't affected. */
  minLogLevel: LogLevelName;
  /** May be partial: missing keys take the defaults. */
  logLimits: Partial<LogLimits>;
  /** May be partial: missing keys take the defaults. */
  logBatch: Partial<LogBatch>;
  /** Default retention; a job's own `retention` replaces it for that job. `{}` keeps everything. */
  retention: RetentionRule;
  /** May be partial. */
  abandoned: Partial<AbandonedConfig>;
  /** May be partial. */
  maintenance: Partial<MaintenanceConfig>;
  /** Notifiers and opt-in rules (spec §19.5). May be partial. */
  notifications: Partial<NotificationsConfig>;
  redact?: RedactFunction;
}

/** The longest delay `setTimeout` supports; longer values fire at once. */
export const MAX_TIMER_MS = 2_147_483_647;

/** Every top-level option (spec §14). Frozen at 1.0: removing or renaming one is a major release. */
export const KNOWN_KEYS = [
  'runStore',
  'logStore',
  'lock',
  'heartbeatIntervalMs',
  'storeTimeoutMs',
  'shutdownGraceMs',
  'timeoutGraceMs',
  'maxDataBytes',
  'redactKeys',
  'redact',
  'minLogLevel',
  'logLimits',
  'logBatch',
  'retention',
  'abandoned',
  'maintenance',
  'notifications',
];

const INTEGER_RANGES: Record<string, [number, number]> = {
  heartbeatIntervalMs: [1000, MAX_TIMER_MS],
  storeTimeoutMs: [100, MAX_TIMER_MS],
  shutdownGraceMs: [0, 600_000],
  timeoutGraceMs: [0, MAX_TIMER_MS],
  maxDataBytes: [1024, 10 * 1024 * 1024],
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isIntegerBetween = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const checkStore = (key: string, value: unknown) => {
  if (!isPlainObject(value)) {
    const example = key === 'lock' ? 'auto' : 'strapi-db';
    throw new Error(`job-runs: config.${key} must be an object like { provider: "${example}" }`);
  }
  if (typeof value.provider !== 'string' || value.provider.trim() === '') {
    throw new Error(`job-runs: config.${key}.provider must be a non-empty string`);
  }
  if (value.providerOptions !== undefined && !isPlainObject(value.providerOptions)) {
    throw new Error(`job-runs: config.${key}.providerOptions must be an object`);
  }
  const extra = Object.keys(value).filter((k) => k !== 'provider' && k !== 'providerOptions');
  if (extra.length > 0) {
    throw new Error(`job-runs: config.${key} has unknown keys: ${extra.join(', ')}`);
  }
};

/**
 * Checks `postgres-advisory` options and fills in the defaults. Throws naming the key, never the
 * value. `auto` takes the same options, used when it picks `postgres-advisory`.
 */
export const postgresAdvisoryOptions = (
  options: Record<string, unknown> = {},
  key = 'lock.providerOptions'
): PostgresAdvisoryOptions => {
  const known = Object.keys(POSTGRES_ADVISORY_DEFAULTS);
  const extra = Object.keys(options).filter((k) => !known.includes(k));
  if (extra.length > 0) {
    throw new Error(
      `job-runs: config.${key} has unknown keys: ${extra.join(', ')} (supported: ${known.join(', ')})`
    );
  }
  const merged = { ...POSTGRES_ADVISORY_DEFAULTS, ...options } as Record<string, unknown>;
  if (merged.mode !== 'transaction' && merged.mode !== 'session') {
    throw new Error(`job-runs: config.${key}.mode must be "transaction" or "session"`);
  }
  if (!isIntegerBetween(merged.maxConnections, 1, 100)) {
    throw new Error(`job-runs: config.${key}.maxConnections must be an integer from 1 to 100`);
  }
  if (!isIntegerBetween(merged.keepAliveMs, 1000, MAX_TIMER_MS)) {
    throw new Error(
      `job-runs: config.${key}.keepAliveMs must be an integer from 1000 to ${MAX_TIMER_MS}`
    );
  }
  return merged as unknown as PostgresAdvisoryOptions;
};

const checkLock = (value: unknown) => {
  checkStore('lock', value);
  const { provider, providerOptions } = value as LockConfig;
  if (provider === 'auto' || provider === 'postgres-advisory') {
    postgresAdvisoryOptions(providerOptions);
  } else if (provider === 'none' && providerOptions && Object.keys(providerOptions).length > 0) {
    throw new Error('job-runs: config.lock.providerOptions: the none lock takes no options');
  }
};

/** Checks a partial object of integer settings against their ranges. Names keys, never values. */
const checkIntegers = (key: string, value: unknown, ranges: Record<string, [number, number]>) => {
  if (!isPlainObject(value)) throw new Error(`job-runs: config.${key} must be an object`);
  const extra = Object.keys(value).filter((k) => !(k in ranges));
  if (extra.length > 0) {
    throw new Error(
      `job-runs: config.${key} has unknown keys: ${extra.join(', ')} (supported: ${Object.keys(ranges).join(', ')})`
    );
  }
  for (const [name, [min, max]] of Object.entries(ranges)) {
    if (value[name] !== undefined && !isIntegerBetween(value[name], min, max)) {
      throw new Error(`job-runs: config.${key}.${name} must be an integer from ${min} to ${max}`);
    }
  }
};

/** Checks a retention rule (config `retention` or a job's `retention`). Throws naming `key`. */
export const checkRetention = (key: string, value: unknown) =>
  checkIntegers(key, value, RETENTION_RANGES);

/** `config.abandoned` with the defaults filled in. */
export const abandonedConfig = (value: Partial<AbandonedConfig> | undefined): AbandonedConfig => ({
  ...ABANDONED_DEFAULTS,
  ...value,
});

/** `config.maintenance` with the defaults filled in. */
export const maintenanceConfig = (
  value: Partial<MaintenanceConfig> | undefined
): MaintenanceConfig => ({ ...MAINTENANCE_DEFAULTS, ...value });

/** `config.logLimits` with the defaults filled in. */
export const logLimits = (value: Partial<LogLimits> | undefined): LogLimits => ({
  ...LOG_LIMITS_DEFAULTS,
  ...value,
});

/** `config.logBatch` with the defaults filled in. */
export const logBatch = (value: Partial<LogBatch> | undefined): LogBatch => ({
  ...LOG_BATCH_DEFAULTS,
  ...value,
});

/** Throws on the first problem. Messages name keys, never option values (they can be secrets). */
export const validateConfig = (config: unknown) => {
  if (!isPlainObject(config)) {
    throw new Error('job-runs: config must be an object');
  }
  const unknown = Object.keys(config).filter((key) => !KNOWN_KEYS.includes(key));
  if (unknown.length > 0) {
    throw new Error(
      `job-runs: unknown config keys: ${unknown.join(', ')} (this version supports ${KNOWN_KEYS.join(', ')})`
    );
  }
  checkStore('runStore', config.runStore);
  checkStore('logStore', config.logStore);
  // Strapi merges the default in first, so `lock` is only missing in direct calls.
  if (config.lock !== undefined) checkLock(config.lock);
  // Strapi merges the defaults in first, so these are only missing in direct calls.
  for (const [key, [min, max]] of Object.entries(INTEGER_RANGES)) {
    const value = config[key];
    if (value !== undefined && !isIntegerBetween(value, min, max)) {
      throw new Error(`job-runs: config.${key} must be an integer from ${min} to ${max}`);
    }
  }
  const { redactKeys, redact } = config;
  if (
    redactKeys !== undefined &&
    !(
      Array.isArray(redactKeys) &&
      redactKeys.every((key) => typeof key === 'string' && key.trim() !== '')
    )
  ) {
    throw new Error('job-runs: config.redactKeys must be a list of non-empty strings');
  }
  if (redact !== undefined && typeof redact !== 'function') {
    throw new Error('job-runs: config.redact must be a function (value, path) => value');
  }
  const { minLogLevel } = config;
  if (minLogLevel !== undefined && !LOG_LEVELS.includes(minLogLevel as LogLevelName)) {
    throw new Error(`job-runs: config.minLogLevel must be one of ${LOG_LEVELS.join(', ')}`);
  }
  if (config.logLimits !== undefined)
    checkIntegers('logLimits', config.logLimits, LOG_LIMIT_RANGES);
  if (config.logBatch !== undefined) checkIntegers('logBatch', config.logBatch, LOG_BATCH_RANGES);
  if (config.retention !== undefined) checkRetention('retention', config.retention);
  const { abandoned, maintenance } = config;
  if (abandoned !== undefined) {
    if (!isPlainObject(abandoned)) throw new Error('job-runs: config.abandoned must be an object');
    const extra = Object.keys(abandoned).filter((k) => !(k in ABANDONED_DEFAULTS));
    if (extra.length > 0) {
      throw new Error(`job-runs: config.abandoned has unknown keys: ${extra.join(', ')}`);
    }
    if (
      abandoned.afterIntervals !== undefined &&
      !isIntegerBetween(abandoned.afterIntervals, 2, 100)
    ) {
      throw new Error('job-runs: config.abandoned.afterIntervals must be an integer from 2 to 100');
    }
    if (abandoned.markFailed !== undefined && typeof abandoned.markFailed !== 'boolean') {
      throw new Error('job-runs: config.abandoned.markFailed must be true or false');
    }
  }
  if (config.notifications !== undefined) validateNotifications(config.notifications);
  if (maintenance !== undefined) {
    if (!isPlainObject(maintenance))
      throw new Error('job-runs: config.maintenance must be an object');
    const extra = Object.keys(maintenance).filter((k) => !(k in MAINTENANCE_DEFAULTS));
    if (extra.length > 0) {
      throw new Error(`job-runs: config.maintenance has unknown keys: ${extra.join(', ')}`);
    }
    if (
      maintenance.schedule !== undefined &&
      (typeof maintenance.schedule !== 'string' || maintenance.schedule.trim() === '')
    ) {
      // An invalid cron expression stops Strapi when the maintenance job is registered (spec §9).
      throw new Error('job-runs: config.maintenance.schedule must be a cron expression string');
    }
  }
};

const config = {
  default: {
    runStore: { provider: 'strapi-db' },
    logStore: { provider: 'strapi-db' },
    lock: { provider: 'auto' },
    heartbeatIntervalMs: 30_000,
    storeTimeoutMs: 5_000,
    shutdownGraceMs: 20_000,
    timeoutGraceMs: 30_000,
    maxDataBytes: 16_384,
    redactKeys: [],
    minLogLevel: 'info',
    logLimits: { ...LOG_LIMITS_DEFAULTS },
    logBatch: { ...LOG_BATCH_DEFAULTS },
    retention: { ...RETENTION_DEFAULTS },
    abandoned: { ...ABANDONED_DEFAULTS },
    maintenance: { ...MAINTENANCE_DEFAULTS },
    notifications: { ...NOTIFICATIONS_DEFAULTS },
  } satisfies JobRunsConfig,
  validator: validateConfig,
};

export default config;
