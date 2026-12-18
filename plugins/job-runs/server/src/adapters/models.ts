import type { Core } from '@strapi/strapi';

import type { RawModel } from '../models';

/**
 * The plugin's only use of Strapi's internal model registry (`strapi.get('models')`): it isn't a
 * public API, so it lives in this adapter (ADR-0015 decision 5) and the compatibility canary
 * covers it. Strapi's own content-manager history, i18n and upload register their tables the
 * same way (ADR-0009, spike S2). Call it from `register()`, before Strapi's schema sync.
 */
export const registerRawModels = (strapi: Core.Strapi, models: RawModel[]) => {
  const registry = strapi.get('models') as { add(model: RawModel): void };
  for (const model of models) {
    registry.add(model);
  }
};
