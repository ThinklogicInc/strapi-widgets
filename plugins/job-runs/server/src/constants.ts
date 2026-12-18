export const PLUGIN_ID = 'job-runs';
export const RUN_UID = 'plugin::job-runs.run';
export const LOG_ENTRY_UID = 'plugin::job-runs.log-entry';
export const RUN_TABLE = 'job_runs_runs';
export const LOG_ENTRY_TABLE = 'job_runs_log_entries';
export const NOTIFICATION_UID = 'plugin::job-runs.notification';
export const NOTIFICATION_TABLE = 'job_runs_notifications';
export const JOB_STATE_UID = 'plugin::job-runs.job-state';
export const JOB_STATE_TABLE = 'job_runs_job_state';

/** A singleton job's lock key (spec §7). */
export const lockKey = (jobName: string) => `job-runs:${jobName}`;
