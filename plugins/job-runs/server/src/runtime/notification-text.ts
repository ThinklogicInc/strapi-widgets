import type { JobRunEvent, JobRunEventType } from '../jobs/types';

/**
 * The ready-made plain-text version of a notification (spec §19.3 `Notification.text`), so simple
 * notifiers need no formatting code. English for now, like the rest of the plugin.
 */

const TITLES: Record<JobRunEventType, (job: string) => string> = {
  'job-runs.run.failed': (job) => `Job ${job} failed`,
  'job-runs.run.recovered': (job) => `Job ${job} recovered`,
  'job-runs.run.succeeded': (job) => `Job ${job} succeeded`,
  'job-runs.run.abandoned': (job) => `Job ${job} was abandoned`,
  'job-runs.run.interrupted': (job) => `Job ${job} was interrupted`,
  'job-runs.run.timed-out': (job) => `Job ${job} timed out`,
  'job-runs.notification.test': () => 'Test notification from job-runs',
};

/** Compact durations, as in the admin (v0.4.1 Q2): `850 ms`, `12.4 s`, `1m 23s`, `1h 02m`. */
export const formatDuration = (ms: number) => {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, '')} s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60)
    return `${minutes}m ${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
};

export const notificationText = (event: JobRunEvent) => {
  const { data } = event;
  const lines = [
    `Status: ${data.status}`,
    `Run: ${data.runId} (${data.trigger}, on ${data.instance})`,
  ];
  if (data.durationMs !== null) lines.push(`Duration: ${formatDuration(data.durationMs)}`);
  if (data.summary) lines.push(`Summary: ${data.summary}`);
  if (data.error) lines.push(`Error: ${data.error.name}: ${data.error.message}`);
  if (data.consecutiveFailures > 1) lines.push(`Failures in a row: ${data.consecutiveFailures}`);
  return {
    title: TITLES[event.type](data.jobName),
    body: lines.join('\n'),
    url: data.adminUrl,
  };
};
