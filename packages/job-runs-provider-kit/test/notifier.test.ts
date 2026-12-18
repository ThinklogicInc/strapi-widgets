import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { describeNotifierContract } from '../src/conformance/index.js';
import { notifierError } from '../src/helpers/index.js';
import type { Notification, Notifier, NotifierModule } from '../src/notifier.js';

const test = { describe, it, beforeEach, afterEach };

/** A minimal in-memory notifier, proving the suite can be passed. */
const memory = () => {
  const inbox: Notification[] = [];
  let broken = false;
  const notifier: Notifier = {
    async send(notification, { signal }) {
      if (signal.aborted) throw notifierError('aborted', { cause: signal.reason });
      if (broken) throw notifierError('target answered 503', { retryAfterMs: 1000 });
      inbox.push(notification);
      return { providerMessageId: `msg-${inbox.length}` };
    },
    healthCheck: async () => ({ ok: true }),
  };
  return {
    notifier,
    delivered: () => inbox,
    breakTarget: () => {
      broken = true;
    },
  };
};

const module: NotifierModule<{ token: string }> = {
  validateOptions(raw) {
    const o = raw as { token?: unknown };
    if (typeof o?.token !== 'string' || o.token.length < 8) {
      throw new Error('token must be a string of at least 8 characters');
    }
    return { token: o.token };
  },
  init: () => memory().notifier,
};

describe('the notifier suite can be passed (in-memory notifier)', () => {
  describeNotifierContract(test, async () => memory(), {
    module: module as NotifierModule<unknown>,
    invalidOptions: [{}, { token: 3 }],
    secret: { options: { token: 'short' }, value: 'short' },
  });
});

describe('notifierError', () => {
  it('builds an Error with retryable and retryAfterMs as plain properties', () => {
    const cause = new Error('socket hang up');
    const error = notifierError('Slack returned 404', { retryable: false, cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('NotifierError');
    expect(error.retryable).toBe(false);
    expect(error.cause).toBe(cause);
    expect(notifierError('slow down', { retryAfterMs: 2000 }).retryAfterMs).toBe(2000);
  });
});
