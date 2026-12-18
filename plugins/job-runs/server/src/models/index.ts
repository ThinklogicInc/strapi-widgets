import {
  JOB_STATE_TABLE,
  JOB_STATE_UID,
  LOG_ENTRY_TABLE,
  LOG_ENTRY_UID,
  NOTIFICATION_TABLE,
  NOTIFICATION_UID,
  RUN_TABLE,
  RUN_UID,
} from '../constants';

/**
 * The built-in `strapi-db` stores' tables (spec §4) and the notification outbox's two tables
 * (spec §19.6, v0.5.0; always in the Strapi database, whatever stores are configured), as raw
 * database models: not content types,
 * so they never appear in the Content Manager or data transfer (ADR-0009, spikes S2 and S3).
 *
 * - **Always registered,** whatever stores are configured: an unregistered model's table is
 *   dropped by Strapi's schema sync, with its data.
 * - **Uniqueness only comes from declared unique indexes;** `unique: true` creates no constraint.
 * - **Index names are final:** renaming one leaves the old index behind, and adding a unique index
 *   to a table with duplicates stops Strapi from starting (breaking changes, ADR-0005).
 * - Attribute names become snake_case columns (`runId` → `run_id`).
 * - `status`, `trigger`, `level` and `source` are plain strings; the plugin validates them.
 */
export interface RawModel {
  uid: string;
  singularName: string;
  tableName: string;
  attributes: Record<string, Record<string, unknown>>;
  indexes: Array<{ name: string; columns: string[]; type?: 'unique' }>;
}

const required = { column: { notNullable: true } };

export const runModel: RawModel = {
  uid: RUN_UID,
  singularName: 'run',
  tableName: RUN_TABLE,
  attributes: {
    id: { type: 'increments' },
    runId: { type: 'string', ...required },
    jobName: { type: 'string', ...required },
    status: { type: 'string', ...required },
    trigger: { type: 'string', ...required },
    triggeredBy: { type: 'integer' },
    instance: { type: 'string' },
    startedAt: { type: 'datetime', ...required },
    finishedAt: { type: 'datetime' },
    heartbeatAt: { type: 'datetime', ...required },
    timedOutAt: { type: 'datetime' },
    durationMs: { type: 'integer' },
    summary: { type: 'string' },
    data: { type: 'json' },
    error: { type: 'json' },
  },
  indexes: [
    { name: 'job_runs_runs_run_id_uq', columns: ['run_id'], type: 'unique' },
    { name: 'job_runs_runs_job_started_idx', columns: ['job_name', 'started_at'] },
    { name: 'job_runs_runs_status_heartbeat_idx', columns: ['status', 'heartbeat_at'] },
  ],
};

export const logEntryModel: RawModel = {
  uid: LOG_ENTRY_UID,
  singularName: 'log-entry',
  tableName: LOG_ENTRY_TABLE,
  attributes: {
    id: { type: 'increments' },
    runId: { type: 'string', ...required },
    seq: { type: 'integer', ...required },
    timestamp: { type: 'datetime' },
    level: { type: 'string', ...required },
    message: { type: 'text' },
    context: { type: 'json' },
    source: { type: 'string', ...required },
  },
  indexes: [
    { name: 'job_runs_log_entries_run_seq_uq', columns: ['run_id', 'seq'], type: 'unique' },
    { name: 'job_runs_log_entries_timestamp_idx', columns: ['timestamp'] },
  ],
};

/** One row per notification per notifier (spec §19.6). */
export const notificationModel: RawModel = {
  uid: NOTIFICATION_UID,
  singularName: 'notification',
  tableName: NOTIFICATION_TABLE,
  attributes: {
    id: { type: 'increments' },
    notificationId: { type: 'string', ...required },
    notifier: { type: 'string', ...required },
    rule: { type: 'string', ...required },
    event: { type: 'json', ...required },
    status: { type: 'string', ...required },
    attempts: { type: 'integer', ...required },
    nextAttemptAt: { type: 'datetime' },
    claimedBy: { type: 'string' },
    claimedUntil: { type: 'datetime' },
    lastError: { type: 'text' },
    providerMessageId: { type: 'string' },
    createdAt: { type: 'datetime', ...required },
    deliveredAt: { type: 'datetime' },
  },
  indexes: [
    { name: 'job_runs_notifications_id_uq', columns: ['notification_id'], type: 'unique' },
    { name: 'job_runs_notifications_due_idx', columns: ['status', 'next_attempt_at'] },
  ],
};

/** Each job's last outcome and failure streak, for `on-change` and `consecutiveFailures`. */
export const jobStateModel: RawModel = {
  uid: JOB_STATE_UID,
  singularName: 'job-state',
  tableName: JOB_STATE_TABLE,
  attributes: {
    id: { type: 'increments' },
    jobName: { type: 'string', ...required },
    lastOutcome: { type: 'string' },
    consecutiveFailures: { type: 'integer', ...required },
    lastRunId: { type: 'string' },
    updatedAt: { type: 'datetime' },
  },
  indexes: [{ name: 'job_runs_job_state_job_uq', columns: ['job_name'], type: 'unique' }],
};

export const models = [runModel, logEntryModel, notificationModel, jobStateModel];
