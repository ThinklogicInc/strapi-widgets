/**
 * `config.notifications` (spec §19.5): checked by hand like the rest of the config (spike S10).
 * Rules are opt-in: nothing is sent unless a rule names its events, jobs and notifiers. Messages
 * name keys, rules and notifiers, never option values.
 */
import type { JobRunEventType } from '../jobs/types';

export interface NotifierConfig {
  /** `"log"` (built in), or a notifier package resolved from the host app. */
  provider: string;
  /** Opaque to the plugin: checked by the notifier's own `validateOptions`. Never logged. */
  providerOptions?: Record<string, unknown>;
  /** Most sends at once for this notifier (default 2). */
  maxConcurrency?: number;
  /** Time allowed for one send (default 10 s). */
  sendTimeoutMs?: number;
}

export type NotificationPolicy = 'on-change' | 'every';

export interface NotificationRule {
  name: string;
  /** Listed by name; no wildcard. */
  events: JobRunEventType[];
  /** Job names, or `"*"` for every job, chosen deliberately. */
  jobs: string[] | '*';
  notifiers: string[];
  /** Default `"on-change"`. */
  policy?: NotificationPolicy;
}

export interface DeliveryConfig {
  maxAttempts: number;
  backoff: { initialMs: number; maxMs: number };
  /** Days delivered notifications are kept. Dead ones are kept 30 days. */
  retentionDays: number;
}

export interface NotificationsConfig {
  enabled: boolean;
  /** CloudEvents `source`; default `strapi://<app name>/job-runs`. */
  source?: string;
  notifiers: Record<string, NotifierConfig>;
  rules: NotificationRule[];
  delivery: DeliveryConfig;
  /** `false`: this instance never sends (it still enqueues). */
  dispatch: boolean;
}

/** Event types a rule can list. `job-runs.notification.test` is only sent by the test action. */
export const RULE_EVENTS: JobRunEventType[] = [
  'job-runs.run.failed',
  'job-runs.run.recovered',
  'job-runs.run.abandoned',
  'job-runs.run.interrupted',
  'job-runs.run.timed-out',
  'job-runs.run.succeeded',
];

export const DELIVERY_DEFAULTS: DeliveryConfig = {
  maxAttempts: 8,
  backoff: { initialMs: 5_000, maxMs: 3_600_000 },
  retentionDays: 7,
};
export const NOTIFIER_DEFAULTS = { maxConcurrency: 2, sendTimeoutMs: 10_000 };
export const DEAD_RETENTION_DAYS = 30;

export const NOTIFICATIONS_DEFAULTS: NotificationsConfig = {
  enabled: false,
  notifiers: {},
  rules: [],
  delivery: DELIVERY_DEFAULTS,
  dispatch: true,
};

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_NAME = 100;
const KEYS = ['enabled', 'source', 'notifiers', 'rules', 'delivery', 'dispatch'];
const NOTIFIER_KEYS = ['provider', 'providerOptions', 'maxConcurrency', 'sendTimeoutMs'];
const RULE_KEYS = ['name', 'events', 'jobs', 'notifiers', 'policy'];
const DELIVERY_KEYS = ['maxAttempts', 'backoff', 'retentionDays'];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const fail = (message: string): never => {
  throw new Error(`job-runs: config.notifications${message}`);
};
const extraKeys = (where: string, value: Record<string, unknown>, known: string[]) => {
  const extra = Object.keys(value).filter((key) => !known.includes(key));
  if (extra.length > 0) fail(`${where} has unknown keys: ${extra.join(', ')}`);
};
const isNameList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => typeof item === 'string' && item.trim() !== '');

const checkNotifier = (name: string, value: unknown) => {
  const where = `.notifiers.${name}`;
  if (!NAME.test(name) || name.length > MAX_NAME) {
    fail(`.notifiers: "${name}" isn't a valid notifier name (lowercase kebab-case)`);
  }
  if (!isPlainObject(value)) return fail(`${where} must be an object like { provider: "log" }`);
  extraKeys(where, value, NOTIFIER_KEYS);
  if (typeof value.provider !== 'string' || value.provider.trim() === '') {
    fail(`${where}.provider must be a non-empty string`);
  }
  if (value.providerOptions !== undefined && !isPlainObject(value.providerOptions)) {
    fail(`${where}.providerOptions must be an object`);
  }
  if (value.maxConcurrency !== undefined && !isInt(value.maxConcurrency, 1, 50)) {
    fail(`${where}.maxConcurrency must be an integer from 1 to 50`);
  }
  if (value.sendTimeoutMs !== undefined && !isInt(value.sendTimeoutMs, 100, 600_000)) {
    fail(`${where}.sendTimeoutMs must be an integer from 100 to 600000`);
  }
};

const checkRule = (
  index: number,
  value: unknown,
  notifierNames: Set<string>,
  seen: Set<string>
) => {
  if (!isPlainObject(value)) return fail(`.rules[${index}] must be an object`);
  const name = typeof value.name === 'string' ? value.name : '';
  const where = name ? ` rule "${name}"` : `.rules[${index}]`;
  if (name.trim() === '' || name.length > MAX_NAME) {
    fail(`.rules[${index}] needs a name (at most ${MAX_NAME} characters)`);
  }
  if (seen.has(name)) fail(`: two rules are named "${name}"`);
  seen.add(name);
  extraKeys(where, value, RULE_KEYS);

  const { events, jobs, notifiers, policy } = value;
  if (!isNameList(events)) {
    fail(
      `${where} needs events: a list of event types, by name (there's no default and no wildcard)`
    );
  }
  for (const event of events as string[]) {
    if (event.includes('*'))
      fail(`${where}: events can't use a wildcard ("${event}"); list each event type`);
    if (event === 'job-runs.notification.test') {
      fail(`${where}: "job-runs.notification.test" is only sent by the test action, not by rules`);
    }
    if (!RULE_EVENTS.includes(event as JobRunEventType)) {
      fail(`${where}: unknown event type "${event}" (known: ${RULE_EVENTS.join(', ')})`);
    }
  }
  if (jobs !== '*' && !isNameList(jobs)) {
    fail(`${where} needs jobs: a list of job names, or "*" for every job (there's no default)`);
  }
  if (!isNameList(notifiers)) fail(`${where} needs notifiers: a list of notifier names`);
  for (const notifier of notifiers as string[]) {
    if (!notifierNames.has(notifier)) fail(`${where}: unknown notifier "${notifier}"`);
  }
  if (policy !== undefined && policy !== 'on-change' && policy !== 'every') {
    fail(`${where}: policy must be "on-change" or "every"`);
  }
};

const checkDelivery = (value: unknown) => {
  if (!isPlainObject(value)) return fail('.delivery must be an object');
  extraKeys('.delivery', value, DELIVERY_KEYS);
  if (value.maxAttempts !== undefined && !isInt(value.maxAttempts, 1, 50)) {
    fail('.delivery.maxAttempts must be an integer from 1 to 50');
  }
  if (value.retentionDays !== undefined && !isInt(value.retentionDays, 1, 365)) {
    fail('.delivery.retentionDays must be an integer from 1 to 365');
  }
  if (value.backoff !== undefined) {
    const { backoff } = value;
    if (!isPlainObject(backoff)) return fail('.delivery.backoff must be an object');
    extraKeys('.delivery.backoff', backoff, ['initialMs', 'maxMs']);
    const initial = backoff.initialMs ?? DELIVERY_DEFAULTS.backoff.initialMs;
    const max = backoff.maxMs ?? DELIVERY_DEFAULTS.backoff.maxMs;
    if (!isInt(initial, 100, 3_600_000)) {
      fail('.delivery.backoff.initialMs must be an integer from 100 to 3600000');
    }
    if (!isInt(max, initial as number, 86_400_000)) {
      fail('.delivery.backoff.maxMs must be an integer from initialMs to 86400000');
    }
  }
};

/** Throws on the first problem. Checked whether or not notifications are enabled. */
export const validateNotifications = (value: unknown) => {
  if (!isPlainObject(value)) return fail(' must be an object');
  extraKeys('', value, KEYS);
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    fail('.enabled must be true or false');
  }
  if (value.dispatch !== undefined && typeof value.dispatch !== 'boolean') {
    fail('.dispatch must be true or false');
  }
  if (
    value.source !== undefined &&
    (typeof value.source !== 'string' || value.source.trim() === '')
  ) {
    fail('.source must be a non-empty string');
  }
  const notifiers = value.notifiers ?? {};
  if (!isPlainObject(notifiers)) return fail('.notifiers must be an object of named notifiers');
  for (const [name, notifier] of Object.entries(notifiers)) checkNotifier(name, notifier);
  const rules = value.rules ?? [];
  if (!Array.isArray(rules)) return fail('.rules must be a list');
  const names = new Set(Object.keys(notifiers));
  const seen = new Set<string>();
  for (const [index, rule] of rules.entries()) checkRule(index, rule, names, seen);
  if (value.delivery !== undefined) checkDelivery(value.delivery);
};

/** `config.notifications` with every default filled in (Strapi may not merge nested defaults). */
export const notificationsConfig = (
  value: Partial<NotificationsConfig> | undefined
): NotificationsConfig => {
  const delivery = (value?.delivery ?? {}) as Partial<DeliveryConfig>;
  return {
    ...NOTIFICATIONS_DEFAULTS,
    ...value,
    notifiers: value?.notifiers ?? {},
    rules: value?.rules ?? [],
    delivery: {
      ...DELIVERY_DEFAULTS,
      ...delivery,
      backoff: { ...DELIVERY_DEFAULTS.backoff, ...delivery.backoff },
    },
  };
};
