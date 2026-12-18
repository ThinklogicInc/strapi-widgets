import type { JobRunEvent, JobRunEventData, JobRunEventType } from '../jobs/types';

/**
 * Builds run lifecycle events in the CloudEvents 1.0 shape (spec §19.2). The model is a public
 * API that freezes at 1.0; see the versioning rules there.
 */
export const MAX_CONSECUTIVE_FAILURES = 100;

/** `strapi://<app name>/job-runs`, with the name percent-encoded (`@acme/cms` is one segment). */
export const eventSource = (appName: unknown) =>
  `strapi://${encodeURIComponent(typeof appName === 'string' && appName !== '' ? appName : 'strapi')}/job-runs`;

export const createEvent = (
  type: JobRunEventType,
  data: JobRunEventData,
  { id, source, time = new Date() }: { id: string; source: string; time?: Date }
): JobRunEvent => ({
  specversion: '1.0',
  id,
  source,
  type,
  subject: data.jobName,
  time: time.toISOString(),
  datacontenttype: 'application/json',
  jobrunsdataversion: '1',
  data,
});

/**
 * Failed runs in a row, counting `runId` itself as one, from a newest-first page of the job's
 * runs. Runs newer than `runId` are ignored, a `succeeded` run ends the streak, and other statuses
 * (`running`, `skipped`, `interrupted`) neither count nor end it. If `runId` isn't in the page
 * (its record failed to save), the count starts from the newest run.
 */
export const countConsecutiveFailures = (
  runs: Array<{ runId: string; status: string }>,
  runId: string
) => {
  const self = runs.findIndex((run) => run.runId === runId);
  let count = 1;
  for (const run of runs.slice(self + 1)) {
    if (run.status === 'succeeded') break;
    if (run.status === 'failed' && run.runId !== runId) count += 1;
  }
  return Math.min(count, MAX_CONSECUTIVE_FAILURES);
};
