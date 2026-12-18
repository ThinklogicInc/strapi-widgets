import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from './constants';
import type { JobRegistry } from './jobs/types';
import { PERMISSION_ACTIONS } from './permissions';
import type { LockService } from './services/lock';
import type { LogCapture } from './services/logs';
import type { Scheduler } from './services/scheduler';

const services = (strapi: Core.Strapi) => ({
  lock: strapi.plugin(PLUGIN_ID).service('lock') as LockService,
  logs: strapi.plugin(PLUGIN_ID).service('logs') as LogCapture,
  registry: strapi.plugin(PLUGIN_ID).service('registry') as JobRegistry,
  scheduler: strapi.plugin(PLUGIN_ID).service('scheduler') as Scheduler,
});

const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  await strapi.admin.services.permission.actionProvider.registerMany([...PERMISSION_ACTIONS]);
  // Resolves the configured stores; a bad provider stops Strapi here (spec §3.1).
  await strapi.plugin(PLUGIN_ID).service('stores').init();
  const { lock, logs, registry, scheduler } = services(strapi);
  // Resolves config.lock (spec §7) the same way, then checks the singleton jobs so far. Jobs
  // registered later are checked when they're registered.
  await lock.init();
  await lock.checkJobs(registry.list());
  // Captures strapi.log lines written during runs (spec §8), before any job can start.
  logs.start();
  // Starts the notifiers prepared in register() (spec §19).
  await strapi.plugin(PLUGIN_ID).service('notifiers').init();
  // Schedules the jobs registered so far, if cron is enabled on this instance (spec §9). Jobs
  // registered later (e.g. in the host's bootstrap) are scheduled when they're registered.
  scheduler.start(registry.list());
  // Sends the notification outbox, when notifications are on and this instance dispatches (§19).
  strapi.plugin(PLUGIN_ID).service('dispatcher').start();
};

export default bootstrap;
