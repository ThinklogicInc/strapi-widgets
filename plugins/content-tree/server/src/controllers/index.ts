import type { Core } from '@strapi/strapi';

import folders from './folders';
import items from './items';
import settings from './settings';

// Explicit type: an inferred one points into pnpm's store and can't be written to the .d.ts
// files (TS2742; ADR-0002, spike S1).
const controllers: Record<string, (params: { strapi: Core.Strapi }) => Core.Controller> = {
  folders,
  items,
  settings,
};

export default controllers;
