import type { Core } from '@strapi/strapi';

import actions from './actions';
import jobs from './jobs';
import runs from './runs';
import settings from './settings';

// Explicit type: keeps the generated .d.ts free of the kit's and Strapi's internal types (TS2742).
const controllers: Record<string, (params: { strapi: Core.Strapi }) => Core.Controller> = {
  actions: actions as never,
  jobs: jobs as never,
  runs: runs as never,
  settings: settings as never,
};

export default controllers;
