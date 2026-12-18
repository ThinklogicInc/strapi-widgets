import type {
  Instance,
  Job,
  LockSettings,
  LogLine,
  LogSettings,
  RunDetail,
  RunSettings,
  RunSummary,
  Settings,
} from './types';

/**
 * The keys of each admin API response type, as values, so a sandbox test can check a live
 * response has exactly these keys (v0.7.0 decision 5: the types are hand-written copies of the
 * server's). `exact` fails to compile when a list misses a key of its type or names one it
 * doesn't have, so the lists can't drift from the types.
 */
type Exactly<T, K extends readonly PropertyKey[]> = [Exclude<keyof T, K[number]>] extends [never]
  ? [Exclude<K[number], keyof T>] extends [never]
    ? K
    : { error: 'names a key the type does not have'; keys: Exclude<K[number], keyof T> }
  : { error: 'misses keys of the type'; keys: Exclude<keyof T, K[number]> };

const exact =
  <T>() =>
  <const K extends readonly PropertyKey[]>(keys: K & Exactly<T, K>): readonly string[] =>
    keys as readonly string[];

const SUMMARY = [
  'runId',
  'jobName',
  'status',
  'trigger',
  'triggeredBy',
  'triggeredByName',
  'instance',
  'startedAt',
  'finishedAt',
  'heartbeatAt',
  'timedOutAt',
  'durationMs',
  'summary',
  'error',
  'abandoned',
  'overdueAfterTimeout',
] as const;

export const RUN_SUMMARY_KEYS = exact<RunSummary>()(SUMMARY);

export const RUN_DETAIL_KEYS = exact<RunDetail>()([...SUMMARY, 'data', 'logCount']);

export const JOB_KEYS = exact<Job>()([
  'name',
  'description',
  'schedule',
  'singleton',
  'overlap',
  'timeoutMs',
  'retention',
  'internal',
]);

export const INSTANCE_KEYS = exact<Instance>()([
  'host',
  'cronEnabled',
  'runStore',
  'logStore',
  'lock',
  'unprotectedSingletons',
]);

export const LOG_LINE_KEYS = exact<LogLine>()([
  'runId',
  'seq',
  'timestamp',
  'level',
  'message',
  'context',
  'source',
]);

export const SETTINGS_KEYS = exact<Settings>()([
  'instance',
  'stores',
  'lock',
  'runs',
  'logs',
  'notifications',
]);

export const LOCK_SETTINGS_KEYS = exact<LockSettings>()([
  'provider',
  'configured',
  'capabilities',
  'health',
  'mode',
  'maxConnections',
  'keepAliveMs',
  'poolMax',
  'held',
]);

export const RUN_SETTINGS_KEYS = exact<RunSettings>()([
  'heartbeatIntervalMs',
  'storeTimeoutMs',
  'timeoutGraceMs',
  'shutdownGraceMs',
  'maxDataBytes',
  'retention',
  'abandoned',
  'maintenance',
  'redactKeys',
  'customRedact',
]);

export const LOG_SETTINGS_KEYS = exact<LogSettings>()(['minLogLevel', 'limits', 'batch']);
