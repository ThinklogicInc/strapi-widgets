import type { Core } from '@strapi/strapi';
import type { Notifier, NotifierModule } from '@thinklogicinc/job-runs-provider-kit';

import { NOTIFIER_DEFAULTS, type NotificationsConfig, notificationsConfig } from '../config';
import { PLUGIN_ID } from '../constants';
import { logNotifier } from '../providers/log-notifier';
import { loadProviderModule, pluginLogger } from '../providers/resolve';
import { errorText } from '../runtime/best-effort';

const BUILT_INS: Record<string, NotifierModule<unknown>> = {
  log: logNotifier as NotifierModule<unknown>,
};

export interface ActiveNotifier {
  name: string;
  notifier: Notifier;
  maxConcurrency: number;
  sendTimeoutMs: number;
}

export interface NotifierRegistry {
  /**
   * Loads each configured notifier and runs its `validateOptions` (register: before the database
   * starts). A notifier that can't be loaded, or rejects its options, stops Strapi.
   */
  prepare(): void;
  /** Starts the notifiers (bootstrap). */
  init(): Promise<void>;
  get(name: string): ActiveNotifier | undefined;
  list(): ActiveNotifier[];
  destroy(): Promise<void>;
}

/**
 * Hides any string value of a notifier's options that a provider's error message repeats, so a
 * careless `validateOptions` can't print a token at startup (spec §19.8).
 */
export const withoutOptionValues = (message: string, options: unknown): string => {
  const values: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === 'string' && value.length >= 4) values.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(options);
  return values
    .sort((a, b) => b.length - a.length)
    .reduce((text, value) => text.split(value).join('[REDACTED]'), message);
};

/**
 * The configured notifiers (spec §19.3, §19.5). `providerOptions` are opaque: passed to the
 * notifier's `validateOptions` and `init`, never logged, stored or shown.
 */
const notifiers = ({ strapi }: { strapi: Core.Strapi }): NotifierRegistry => {
  const config = () =>
    notificationsConfig(
      strapi.plugin(PLUGIN_ID).config('notifications') as Partial<NotificationsConfig>
    );
  let prepared: Array<{ name: string; module: NotifierModule<unknown>; options: unknown }> = [];
  const active = new Map<string, ActiveNotifier>();

  return {
    prepare() {
      const settings = config();
      prepared = [];
      if (!settings.enabled) return;
      for (const [name, entry] of Object.entries(settings.notifiers)) {
        const module =
          BUILT_INS[entry.provider] ??
          loadProviderModule<NotifierModule<unknown>>(
            strapi,
            `notifier provider for "${name}"`,
            entry.provider
          );
        if (typeof module?.init !== 'function') {
          throw new Error(
            `job-runs: the notifier provider "${entry.provider}" (notifier "${name}") doesn't export init()`
          );
        }
        let options: unknown = entry.providerOptions ?? {};
        if (module.validateOptions) {
          try {
            options = module.validateOptions(options);
          } catch (error) {
            throw new Error(
              `job-runs: config.notifications.notifiers.${name}: the provider "${entry.provider}" ` +
                `rejected its providerOptions: ${withoutOptionValues(errorText(error), entry.providerOptions)}`
            );
          }
        }
        prepared.push({ name, module, options });
      }
      if (settings.rules.length === 0) {
        strapi.log.info(
          '[job-runs] notifications are enabled but no rule is configured, so nothing will be sent'
        );
      }
    },

    async init() {
      const settings = config();
      for (const { name, module, options } of prepared) {
        let notifier: Notifier;
        try {
          notifier = await module.init(options, {
            strapi,
            log: pluginLogger(strapi, `notifier ${name}`),
            notifierName: name,
          });
        } catch (error) {
          const reason = withoutOptionValues(
            errorText(error),
            settings.notifiers[name]?.providerOptions
          );
          throw new Error(`job-runs: the notifier "${name}" failed to start: ${reason}`);
        }
        if (typeof notifier?.send !== 'function') {
          throw new Error(`job-runs: the notifier "${name}" isn't a notifier (no send())`);
        }
        const entry = settings.notifiers[name];
        active.set(name, {
          name,
          notifier,
          maxConcurrency: entry?.maxConcurrency ?? NOTIFIER_DEFAULTS.maxConcurrency,
          sendTimeoutMs: entry?.sendTimeoutMs ?? NOTIFIER_DEFAULTS.sendTimeoutMs,
        });
      }
    },

    get: (name) => active.get(name),
    list: () => [...active.values()],

    async destroy() {
      const current = [...active.values()];
      active.clear();
      for (const { name, notifier } of current) {
        try {
          await notifier.destroy?.();
        } catch (error) {
          strapi.log.warn(`[job-runs] the notifier "${name}" failed to close: ${errorText(error)}`);
        }
      }
    },
  };
};

export default notifiers;
