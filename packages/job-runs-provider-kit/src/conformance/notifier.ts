import assert from 'node:assert/strict';

import type { Notification, Notifier, NotifierModule } from '../notifier.js';
import { type TestApi, withFreshStore } from './harness.js';

/**
 * Called before every test. Return a working notifier (pointed at a test target), and optionally:
 * - `delivered()`: the notifications the target received, to check what `send` delivered
 * - `breakTarget()`: make the target fail (e.g. a mock server answering 500), to check how
 *   `send` reports failures
 * - `cleanup()`, run after the test.
 */
export type NotifierFactory = () => Promise<{
  notifier: Notifier;
  delivered?: () => Notification[] | Promise<Notification[]>;
  breakTarget?: () => void | Promise<void>;
  cleanup?: () => Promise<void>;
}>;

export interface NotifierContractOptions {
  /** The package's module, to check `validateOptions` when it has one. */
  module?: NotifierModule<unknown>;
  /** Options `validateOptions` must reject. */
  invalidOptions?: unknown[];
  /**
   * Invalid options that contain a secret (`value`, e.g. a token): `validateOptions` must reject
   * them without the secret appearing in its error message.
   */
  secret?: { options: unknown; value: string };
  /** How long `send` may take against a working target (default 5000 ms). */
  sendWithinMs?: number;
}

let counter = 0;

/** A complete, valid notification for a failed run, frozen: `send` must not change it. */
export const testNotification = (overrides: Partial<Notification> = {}): Notification => {
  counter += 1;
  const id = `01NOTIFYTEST${String(counter).padStart(14, '0')}`;
  const notification: Notification = {
    id,
    notifier: 'conformance',
    rule: 'conformance-rule',
    createdAt: '2026-12-01T10:00:05.000Z',
    event: {
      specversion: '1.0',
      id: `01EVENTTEST0${String(counter).padStart(14, '0')}`,
      source: 'strapi://conformance/job-runs',
      type: 'job-runs.run.failed',
      subject: 'nightly-report',
      time: '2026-12-01T10:00:05.000Z',
      datacontenttype: 'application/json',
      jobrunsdataversion: '1',
      data: {
        runId: '01RUNTEST00000000000000001',
        jobName: 'nightly-report',
        status: 'failed',
        trigger: 'schedule',
        instance: 'conformance-host',
        startedAt: '2026-12-01T10:00:00.000Z',
        finishedAt: '2026-12-01T10:00:05.000Z',
        durationMs: 5000,
        summary: null,
        error: { name: 'FeedError', message: 'Feed returned 503' },
        consecutiveFailures: 1,
        adminUrl: null,
      },
    },
    text: {
      title: 'Job nightly-report failed',
      body: 'Status: failed\nDuration: 5 s\nError: FeedError: Feed returned 503',
      url: null,
    },
    ...overrides,
  };
  return deepFreeze(notification);
};

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

const context = (signal = new AbortController().signal) => ({ signal, attempt: 1 });

const within = async <T>(work: Promise<T>, ms: number, what: string): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * The notifier conformance suite (spec §19.3, ADR-0014). **Experimental**, like the contract.
 * Every notifier, built-in or add-on, must pass it.
 *
 * ```ts
 * describeNotifierContract({ describe, it, beforeEach, afterEach }, async () => {
 *   const target = await startMockServer();
 *   return {
 *     notifier: await myNotifier.init({ endpoint: target.url, token: "t" }, deps),
 *     delivered: () => target.received(),
 *     breakTarget: () => target.answerWith(500),
 *     cleanup: () => target.stop(),
 *   };
 * }, { module: myNotifier, invalidOptions: [{}], secret: { options: { endpoint: "ftp://x", token: "s3cret-token" }, value: "s3cret-token" } });
 * ```
 */
export const describeNotifierContract = (
  test: TestApi,
  factory: NotifierFactory,
  options: NotifierContractOptions = {}
) => {
  const sendWithinMs = options.sendWithinMs ?? 5_000;

  test.describe('Notifier contract', () => {
    const setup = withFreshStore(test, async () => {
      const { cleanup, ...rest } = await factory();
      return { store: rest, cleanup };
    });

    test.it('has send(), and a healthCheck() that answers { ok } when it has one', async () => {
      const { notifier } = setup();
      assert.equal(typeof notifier.send, 'function');
      if (notifier.healthCheck) {
        const health = await notifier.healthCheck();
        assert.equal(typeof health?.ok, 'boolean');
      }
    });

    test.it('delivers a notification, without changing it', async () => {
      const { notifier, delivered } = setup();
      const notification = testNotification();
      const before = JSON.stringify(notification);
      const result = await within(
        Promise.resolve(notifier.send(notification, context())),
        sendWithinMs,
        'send'
      );
      assert.equal(JSON.stringify(notification), before, 'send changed the notification');
      if (result !== undefined) {
        assert.equal(typeof result, 'object', 'send resolves with nothing or a SendResult');
        const id = (result as { providerMessageId?: unknown }).providerMessageId;
        assert.ok(id === undefined || typeof id === 'string', 'providerMessageId is a string');
      }
      if (delivered) {
        const ids = (await delivered()).map((n) => n.id);
        assert.ok(ids.includes(notification.id), 'the target received the notification');
      }
    });

    test.it('rejects when the signal is already aborted (it was given up on)', async () => {
      const { notifier } = setup();
      const controller = new AbortController();
      controller.abort(new Error('timed out'));
      await assert.rejects(
        within(
          Promise.resolve().then(() =>
            notifier.send(testNotification(), context(controller.signal))
          ),
          sendWithinMs,
          'send with an aborted signal'
        ),
        (error: unknown) => !(error instanceof Error && /took longer than/.test(error.message)),
        'send should reject promptly when ctx.signal is already aborted'
      );
    });

    test.it('reports a failing target by rejecting with a well-formed error', async () => {
      const { notifier, breakTarget } = setup();
      if (!breakTarget) return;
      await breakTarget();
      await assert.rejects(
        within(Promise.resolve(notifier.send(testNotification(), context())), sendWithinMs, 'send'),
        (error: unknown) => {
          assert.ok(error instanceof Error, 'send rejects with an Error');
          const { retryable, retryAfterMs } = error as Error & Record<string, unknown>;
          assert.ok(
            retryable === undefined || typeof retryable === 'boolean',
            'retryable is a boolean'
          );
          assert.ok(
            retryAfterMs === undefined || (typeof retryAfterMs === 'number' && retryAfterMs >= 0),
            'retryAfterMs is a number of milliseconds'
          );
          return true;
        }
      );
    });

    test.it('rejects invalid options at startup, without echoing secrets', () => {
      const { validateOptions } = options.module ?? {};
      if (!validateOptions) return;
      for (const invalid of options.invalidOptions ?? []) {
        assert.throws(() => validateOptions(invalid), Error, `accepted ${JSON.stringify(invalid)}`);
      }
      if (options.secret) {
        const { options: raw, value } = options.secret;
        assert.throws(
          () => validateOptions(raw),
          (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.ok(!String(error.message).includes(value), 'the error message echoes a secret');
            return true;
          }
        );
      }
    });

    test.it('closes cleanly when it has destroy()', async () => {
      const { notifier } = setup();
      await notifier.destroy?.();
    });
  });
};
