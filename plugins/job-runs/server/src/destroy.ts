import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from './constants';
import type { InternalRunner } from './services/runner';

/**
 * Shutdown (spec §10.3). Strapi calls this on SIGTERM and SIGINT, before it closes its HTTP server
 * and database (checked in Strapi 5.60), so runs can still be saved:
 *
 * 1. stop scheduling (cron tasks removed)
 * 2–5. the runner aborts running jobs with a `ShutdownError`, waits up to `shutdownGraceMs`,
 *    saves their log lines, and records the ones still going as `interrupted`
 * 6. their locks are released; the notification dispatcher stops and releases its claims; then
 *    the log transport, the notifiers, the lock provider and the stores close.
 */
const destroy = async ({ strapi }: { strapi: Core.Strapi }) => {
  const plugin = strapi.plugin(PLUGIN_ID);
  plugin.service('scheduler').stop();
  await (plugin.service('runner') as InternalRunner).shutdown(
    plugin.config('shutdownGraceMs') as number
  );
  // Stops claiming notifications and releases this instance's claims (spec §19.6), after the
  // runs' last events were enqueued.
  await plugin.service('dispatcher').stop();
  plugin.service('logs').stop();
  await plugin.service('notifiers').destroy();
  await plugin.service('lock').destroy();
  await plugin.service('stores').destroy();
};

export default destroy;
