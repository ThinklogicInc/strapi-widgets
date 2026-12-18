import type { Core } from '@strapi/strapi';

import { registerRawModels } from './adapters/models';
import { PLUGIN_ID } from './constants';
import { models } from './models';
import type { Maintenance } from './services/maintenance';
import type { NotifierRegistry } from './services/notifiers';
import type { InternalRegistry } from './services/registry';

/**
 * Registers the `strapi-db` tables on every start, whatever stores are configured (spec §4), and
 * the plugin's own maintenance job (spec §10.1; scheduled in bootstrap like any job), and checks the
 * notifiers' options. An invalid `maintenance.schedule` or notifier stops Strapi here.
 */
const register = ({ strapi }: { strapi: Core.Strapi }) => {
  registerRawModels(strapi, models);
  const plugin = strapi.plugin(PLUGIN_ID);
  (plugin.service('registry') as InternalRegistry).registerInternal(
    (plugin.service('maintenance') as Maintenance).definition()
  );
  // Notifier packages are loaded and their options checked now, so a bad one stops Strapi before
  // the database starts (spec §19.5; ADR-0010 B35).
  (plugin.service('notifiers') as NotifierRegistry).prepare();
};

export default register;
