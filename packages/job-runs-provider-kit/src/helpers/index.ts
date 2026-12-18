/**
 * Optional helpers for notifier authors (`@thinklogicinc/job-runs-provider-kit/helpers`).
 * Experimental, like the notifier contract. A notifier doesn't need them: the fields they set
 * are plain properties.
 */
import type { NotifierErrorFields } from '../notifier.js';

/**
 * An error a notifier's `send` can throw: `retryable: false` for failures a retry can't fix (a
 * rejected address, a revoked token), `retryAfterMs` when the target asked to wait (HTTP 429's
 * `Retry-After`).
 *
 *   throw notifierError("Slack returned 404: the webhook was deleted", { retryable: false })
 */
export const notifierError = (
  message: string,
  fields: NotifierErrorFields & { cause?: unknown } = {}
): Error & NotifierErrorFields => {
  const { cause, ...rest } = fields;
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.name = 'NotifierError';
  return Object.assign(error, rest);
};
