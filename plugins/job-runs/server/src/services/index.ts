import type { Core } from '@strapi/strapi';

import dispatcher from './dispatcher';
import events from './events';
import lock from './lock';
import logs from './logs';
import maintenance from './maintenance';
import notifiers from './notifiers';
import outbox from './outbox';
import registry from './registry';
import runner from './runner';
import scheduler from './scheduler';
import stores from './stores';

// Explicit type: keeps the generated .d.ts free of pnpm store paths (TS2742; ADR-0002, S1) and of
// the provider kit's types, which stay private until 1.0 (job-runs roadmap, v0.2.0).
const services: Record<string, (params: { strapi: Core.Strapi }) => Core.Service> = {
  dispatcher,
  events,
  lock,
  logs,
  maintenance,
  notifiers,
  outbox,
  registry,
  runner,
  scheduler,
  stores,
};

export default services;
