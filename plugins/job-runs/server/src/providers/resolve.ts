import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { Core } from '@strapi/strapi';
import type { PluginLogger, ProviderModule } from '@thinklogicinc/job-runs-provider-kit';

import type { StoreConfig } from '../config';

export type ProviderKind = 'runStore' | 'logStore' | 'lock';

const REQUIRED_METHODS: Record<ProviderKind, string[]> = {
  runStore: ['create', 'update', 'heartbeat', 'get', 'list', 'latestByJob', 'findStale', 'prune'],
  logStore: ['append', 'query', 'deleteByRunIds'],
  lock: ['tryAcquire'],
};

/** A logger scoped to the plugin. Providers get it; it never sees their options. */
export const pluginLogger = (strapi: Core.Strapi, scope: string): PluginLogger => ({
  debug: (message, meta) => strapi.log.debug(`[job-runs] ${scope}: ${message}`, meta),
  info: (message, meta) => strapi.log.info(`[job-runs] ${scope}: ${message}`, meta),
  warn: (message, meta) => strapi.log.warn(`[job-runs] ${scope}: ${message}`, meta),
  error: (message, meta) => strapi.log.error(`[job-runs] ${scope}: ${message}`, meta),
});

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Loads a provider package from the host app's root (spec §3.1). */
/** Loads a provider package (or an absolute path) from the host app's root (spec §3.1). */
export const loadProviderModule = <T>(strapi: Core.Strapi, label: string, name: string): T => {
  try {
    const required = createRequire(join(strapi.dirs.app.root, 'package.json'))(name);
    return (required?.default ?? required) as T;
  } catch (error) {
    throw new Error(`job-runs: can't load the ${label} "${name}": ${errorText(error)}`);
  }
};

const loadModule = (strapi: Core.Strapi, kind: ProviderKind, name: string) =>
  loadProviderModule<ProviderModule<unknown, unknown>>(strapi, `${kind} provider`, name);

/**
 * Turns `config.runStore`, `config.logStore` or `config.lock` into a provider. Built-in names come
 * first; any other name is a package. A provider that can't be loaded, fails `init()` or returns
 * something without the contract's methods stops Strapi at startup (spec §3.1). Its options are
 * never logged or echoed.
 */
export const resolveProvider = async <TProvider>(
  strapi: Core.Strapi,
  kind: ProviderKind,
  config: StoreConfig,
  builtIns: Record<string, (strapi: Core.Strapi) => TProvider>
): Promise<TProvider> => {
  const builtIn = builtIns[config.provider];
  let provider: unknown;
  if (builtIn) {
    provider = builtIn(strapi);
  } else {
    const module = loadModule(strapi, kind, config.provider);
    if (typeof module?.init !== 'function') {
      throw new Error(`job-runs: the ${kind} provider "${config.provider}" doesn't export init()`);
    }
    try {
      provider = await module.init(config.providerOptions ?? {}, {
        strapi,
        log: pluginLogger(strapi, `${kind} ${config.provider}`),
      });
    } catch (error) {
      throw new Error(
        `job-runs: the ${kind} provider "${config.provider}" failed to start: ${errorText(error)}`
      );
    }
  }
  const candidate = provider as Record<string, unknown> | null;
  const missing = REQUIRED_METHODS[kind].filter((m) => typeof candidate?.[m] !== 'function');
  if (!candidate?.capabilities || missing.length > 0) {
    throw new Error(
      `job-runs: the ${kind} provider "${config.provider}" isn't a valid ${kind}` +
        (missing.length > 0 ? ` (missing ${missing.join(', ')})` : ' (no capabilities)')
    );
  }
  return provider as TProvider;
};
