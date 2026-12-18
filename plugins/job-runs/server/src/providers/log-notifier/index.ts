import type { Notification, NotifierModule } from '@thinklogicinc/job-runs-provider-kit';

/** Events that call for attention are logged as warnings; the rest as info. */
const WARN_EVENTS = new Set([
  'job-runs.run.failed',
  'job-runs.run.abandoned',
  'job-runs.run.interrupted',
  'job-runs.run.timed-out',
]);

/**
 * The built-in `log` notifier (spec §19, ADR-0014): writes each notification to `strapi.log`. The
 * reference implementation of the notifier contract, and handy in development. It takes no
 * options.
 *
 *   [job-runs] notification dev-log: Job nightly-report failed (rule nightly-failures, 01J…)
 */
export const logNotifier: NotifierModule<Record<string, never>> = {
  validateOptions(raw) {
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 0) {
        throw new Error('the log notifier takes no providerOptions');
      }
    }
    return {};
  },

  init(_options, { strapi, notifierName }) {
    return {
      async send(notification: Notification, { signal }) {
        if (signal.aborted) throw signal.reason ?? new Error('the send was aborted');
        const level = WARN_EVENTS.has(notification.event.type) ? 'warn' : 'info';
        strapi.log[level](
          `[job-runs] notification ${notifierName}: ${notification.text.title} ` +
            `(rule ${notification.rule}, ${notification.id})`,
          {
            event: notification.event.type,
            runId: notification.event.data.runId,
            body: notification.text.body,
          }
        );
      },
      healthCheck: async () => ({ ok: true }),
    };
  },
};
