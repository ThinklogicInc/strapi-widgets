import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from './constants';
import { createPlacementCleanup } from './middlewares/cleanup-placements';

const PERMISSION_ACTIONS = [
  {
    section: 'plugins',
    displayName: 'Browse the content tree',
    uid: 'read',
    pluginName: PLUGIN_ID,
  },
  {
    section: 'plugins',
    displayName: 'Create, rename, move and delete folders',
    uid: 'folders.manage',
    pluginName: PLUGIN_ID,
  },
  {
    section: 'plugins',
    displayName: 'Move and reorder entries between folders',
    uid: 'items.move',
    pluginName: PLUGIN_ID,
  },
  {
    section: 'plugins',
    displayName: 'Change plugin settings',
    uid: 'settings',
    pluginName: PLUGIN_ID,
  },
];

const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  await strapi.admin.services.permission.actionProvider.registerMany(PERMISSION_ACTIONS);

  await strapi.plugin(PLUGIN_ID).service('settings').seedFromConfig();

  strapi.documents.use(createPlacementCleanup(strapi) as any);
};

export default bootstrap;
