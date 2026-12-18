/**
 * The parts of job-runs' provider contract this package implements (job-runs spec §3.3 and §3.4).
 * They're copied here, not imported, so the published types need nothing but this package; a test
 * checks they still match `@thinklogicinc/job-runs-provider-kit` (test/contract-types.test.ts).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSource = 'job' | 'host-logger' | 'strapi';

export interface LogEntry {
  runId: string;
  seq: number;
  timestamp: Date;
  level: LogLevel;
  message: string;
  context: Record<string, unknown> | null;
  source: LogSource;
}

export interface LogQuery {
  runId: string;
  levels?: LogLevel[];
  sources?: LogSource[];
  cursor?: string;
  limit: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface HealthStatus {
  ok: boolean;
  detail?: string;
}

export interface StoreCapabilities {
  scope: 'shared' | 'instance';
  nativeTtl: boolean;
}

export interface LogStore {
  readonly capabilities: StoreCapabilities;
  append(entries: LogEntry[]): Promise<void>;
  query(query: LogQuery): Promise<Page<LogEntry>>;
  count?(runId: string): Promise<number>;
  deleteByRunIds(runIds: string[]): Promise<void>;
  pruneOlderThan?(cutoff: Date): Promise<number>;
  healthCheck?(): Promise<HealthStatus>;
  destroy?(): Promise<void>;
}

export interface PluginLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

/** What job-runs passes to `init()` besides the options. Only `log` is used here. */
export interface ProviderDeps {
  log: PluginLogger;
}
