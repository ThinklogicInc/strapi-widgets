import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';

import type { Core } from '@strapi/strapi';
import type { Notification } from '@thinklogicinc/job-runs-provider-kit';

import { type NotificationsConfig, notificationsConfig } from '../config';
import { NOTIFICATION_UID, PLUGIN_ID } from '../constants';
import type { JobRegistry, JobRunEvent } from '../jobs/types';
import { databaseNow } from '../providers/strapi-db/clock';
import { errorText } from '../runtime/best-effort';
import { notificationText } from '../runtime/notification-text';
import type { NotifierRegistry } from './notifiers';
import { withoutOptionValues } from './notifiers';
import type { Outbox } from './outbox';

/** How often each worker looks for due notifications (it also starts after a local enqueue). */
export const POLL_MS = 5_000;
/** Extra time a claim lasts beyond the notifier's `sendTimeoutMs`. */
const CLAIM_MARGIN_MS = 30_000;
/** Rows read per pass. */
const BATCH = 50;
/** `lastError` is cut to this many characters. */
const MAX_ERROR = 1_000;

interface Row {
  notificationId: string;
  notifier: string;
  rule: string;
  event: JobRunEvent;
  status: string;
  attempts: number;
  createdAt: Date | string;
}

export interface Worker {
  readonly instanceId: string;
  /** One pass: claim what's due and send it, until nothing is due. Never throws. */
  tick(): Promise<number>;
  /** Stops claiming, waits for sends in flight, and releases this worker's claims. */
  stop(): Promise<void>;
}

export interface Dispatcher {
  /** Starts this instance's worker (bootstrap), when notifications are on and `dispatch` is true. */
  start(): void;
  stop(): Promise<void>;
  /** Runs one pass of this instance's worker now. */
  tick(): Promise<number>;
  /** An extra worker with its own claim identity: for tests that stand in for other instances. */
  worker(instanceId: string): Worker;
}

/**
 * Exponential backoff with jitter (spec §19.4): `initialMs × 2^(attempt−1)`, capped at `maxMs`,
 * then a random 50–100 % of it, and never less than the notifier's `retryAfterMs`.
 */
export const retryDelay = (
  attempt: number,
  backoff: { initialMs: number; maxMs: number },
  retryAfterMs: unknown,
  random = Math.random
) => {
  const ceiling = Math.min(backoff.maxMs, backoff.initialMs * 2 ** (attempt - 1));
  const jittered = Math.round(ceiling / 2 + random() * (ceiling / 2));
  const asked = typeof retryAfterMs === 'number' && retryAfterMs > 0 ? retryAfterMs : 0;
  return Math.max(jittered, asked);
};

/**
 * Sends the outbox (spec §19.4, §19.6). Every instance with `dispatch: true` runs a worker; a
 * worker claims each due row with a conditional update, so in normal operation each notification
 * is sent once, and a claim that expires (its instance died) is taken over: at-least-once.
 */
const dispatcher = ({ strapi }: { strapi: Core.Strapi }): Dispatcher => {
  const plugin = () => strapi.plugin(PLUGIN_ID);
  const settings = () =>
    notificationsConfig(plugin().config('notifications') as Partial<NotificationsConfig>);
  const notifiers = () => plugin().service('notifiers') as NotifierRegistry;
  const notifications = () => strapi.db.query(NOTIFICATION_UID);

  const createWorker = (instanceId: string): Worker => {
    const inFlight = new Map<string, number>();
    const sends = new Set<Promise<void>>();
    let stopped = false;
    let running: Promise<number> | null = null;
    let again = false;

    const release = (notifier: string) =>
      inFlight.set(notifier, Math.max(0, (inFlight.get(notifier) ?? 1) - 1));

    const finish = async (row: Row, data: Record<string, unknown>) => {
      await notifications().updateMany({
        where: { notificationId: row.notificationId, claimedBy: instanceId },
        data: { ...data, claimedBy: null, claimedUntil: null },
      });
    };

    const send = async (row: Row) => {
      const config = settings();
      const active = notifiers().get(row.notifier);
      const attempt = row.attempts + 1;
      if (!active) return; // not configured here (anymore): the claim expires for another instance
      const notification: Notification = {
        id: row.notificationId,
        event: row.event,
        notifier: row.notifier,
        rule: row.rule,
        createdAt: new Date(row.createdAt).toISOString(),
        text: notificationText(row.event),
      };
      const controller = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      try {
        const result = await Promise.race([
          Promise.resolve().then(() =>
            active.notifier.send(notification, { signal: controller.signal, attempt })
          ),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              const error = new Error(
                `no answer within sendTimeoutMs (${active.sendTimeoutMs} ms)`
              );
              error.name = 'TimeoutError';
              controller.abort(error);
              reject(error);
            }, active.sendTimeoutMs);
          }),
        ]);
        clearTimeout(timer);
        const id = (result as { providerMessageId?: unknown } | undefined)?.providerMessageId;
        await finish(row, {
          status: 'delivered',
          attempts: attempt,
          deliveredAt: await databaseNow(strapi),
          providerMessageId: typeof id === 'string' ? id.slice(0, 255) : null,
          lastError: null,
        });
      } catch (error) {
        clearTimeout(timer);
        const fields = error as { retryable?: unknown; retryAfterMs?: unknown };
        const options = config.notifiers[row.notifier]?.providerOptions;
        const lastError = withoutOptionValues(errorText(error), options).slice(0, MAX_ERROR);
        const dead = fields?.retryable === false || attempt >= config.delivery.maxAttempts;
        if (dead) {
          strapi.log.warn(
            `[job-runs] notification ${row.notificationId} to ${row.notifier} is dead after ` +
              `${attempt} attempt(s): ${lastError}`
          );
          await finish(row, { status: 'dead', attempts: attempt, lastError, nextAttemptAt: null });
        } else {
          const delay = retryDelay(attempt, config.delivery.backoff, fields?.retryAfterMs);
          const now = await databaseNow(strapi);
          await finish(row, {
            status: 'pending',
            attempts: attempt,
            lastError,
            nextAttemptAt: new Date(now.getTime() + delay),
          });
        }
      }
    };

    /** Claims due rows, at most the free slots of each notifier configured here. */
    const claim = async (): Promise<Row[]> => {
      const active = notifiers().list();
      const free = new Map(
        active.map((n) => [n.name, n.maxConcurrency - (inFlight.get(n.name) ?? 0)] as const)
      );
      const names = [...free].filter(([, slots]) => slots > 0).map(([name]) => name);
      if (names.length === 0) return [];
      const now = await databaseNow(strapi);
      const expiredOrFree = [{ claimedUntil: null }, { claimedUntil: { $lt: now } }];
      const due = (await notifications().findMany({
        where: {
          status: { $in: ['pending', 'sending'] },
          notifier: { $in: names },
          nextAttemptAt: { $lte: now },
          $or: expiredOrFree,
        },
        orderBy: [{ nextAttemptAt: 'asc' }],
        limit: BATCH,
      })) as Row[];
      const claimed: Row[] = [];
      for (const row of due) {
        if ((free.get(row.notifier) ?? 0) <= 0) continue;
        const sendTimeoutMs = notifiers().get(row.notifier)?.sendTimeoutMs ?? 10_000;
        const { count } = (await notifications().updateMany({
          where: {
            notificationId: row.notificationId,
            status: { $in: ['pending', 'sending'] },
            $or: expiredOrFree,
          },
          data: {
            status: 'sending',
            claimedBy: instanceId,
            claimedUntil: new Date(now.getTime() + sendTimeoutMs + CLAIM_MARGIN_MS),
          },
        })) as { count: number };
        if (count === 1) {
          claimed.push(row);
          free.set(row.notifier, (free.get(row.notifier) ?? 0) - 1);
        }
      }
      return claimed;
    };

    const pass = async () => {
      let total = 0;
      while (!stopped) {
        const rows = await claim();
        if (rows.length === 0) break;
        total += rows.length;
        await Promise.all(
          rows.map((row) => {
            inFlight.set(row.notifier, (inFlight.get(row.notifier) ?? 0) + 1);
            const sending = send(row)
              .catch((error: unknown) => {
                // Only a database failure gets here; the claim expires and the row is retried.
                strapi.log.warn(
                  `[job-runs] couldn't record notification ${row.notificationId}: ${errorText(error)}`
                );
              })
              .finally(() => {
                release(row.notifier);
                sends.delete(sending);
              });
            sends.add(sending);
            return sending;
          })
        );
      }
      return total;
    };

    const tick = async (): Promise<number> => {
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        let total = 0;
        try {
          do {
            again = false;
            total += await pass();
          } while (again && !stopped);
        } catch (error) {
          strapi.log.warn(
            `[job-runs] the notification dispatcher failed a pass: ${errorText(error)}`
          );
        } finally {
          running = null;
        }
        return total;
      })();
      return running;
    };

    return {
      instanceId,
      tick,
      async stop() {
        stopped = true;
        await running;
        await Promise.allSettled([...sends]);
        // Spec §19.6: release what this worker still holds, so another instance sends it now.
        await notifications().updateMany({
          where: { claimedBy: instanceId, status: 'sending' },
          data: { status: 'pending', claimedBy: null, claimedUntil: null },
        });
      },
    };
  };

  const own = createWorker(
    `${hostname().slice(0, 100)}:${process.pid}:${randomBytes(4).toString('hex')}`
  );
  let timer: NodeJS.Timeout | undefined;
  let started = false;
  let warned = false;

  /** Spec §19.5: rules naming jobs that aren't registered are worth one warning, not a failure. */
  const warnUnknownJobs = () => {
    if (warned) return;
    warned = true;
    const known = new Set((plugin().service('registry') as JobRegistry).list().map((j) => j.name));
    for (const rule of settings().rules) {
      if (rule.jobs === '*') continue;
      const unknown = rule.jobs.filter((job) => !known.has(job));
      if (unknown.length > 0) {
        strapi.log.warn(
          `[job-runs] notification rule "${rule.name}" names jobs that aren't registered (yet): ${unknown.join(', ')}`
        );
      }
    }
  };

  return {
    start() {
      const config = settings();
      if (!config.enabled || started) return;
      warnUnknownJobs();
      if (!config.dispatch) {
        strapi.log.info('[job-runs] notifications.dispatch is false: this instance never sends');
        return;
      }
      started = true;
      (plugin().service('outbox') as Outbox).onEnqueued(() => void own.tick());
      timer = setInterval(() => void own.tick(), POLL_MS);
      timer.unref?.();
      void own.tick();
    },
    async stop() {
      clearInterval(timer);
      if (!started) return;
      started = false;
      await own.stop();
    },
    tick: () => own.tick(),
    worker: (instanceId) => createWorker(instanceId),
  };
};

export default dispatcher;
