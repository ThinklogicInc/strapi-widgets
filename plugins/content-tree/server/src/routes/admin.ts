import { ACTIONS } from '../constants';

const withPermissions = (...actions: string[]) => [
  'admin::isAuthenticatedAdmin',
  { name: 'admin::hasPermissions', config: { actions } },
];

export default {
  type: 'admin',
  routes: [
    {
      method: 'GET',
      path: '/folders',
      handler: 'folders.find',
      config: { policies: withPermissions(ACTIONS.read) },
    },
    {
      method: 'POST',
      path: '/folders',
      handler: 'folders.create',
      config: { policies: withPermissions(ACTIONS.manageFolders) },
    },
    {
      method: 'PUT',
      path: '/folders/:id',
      handler: 'folders.update',
      config: { policies: withPermissions(ACTIONS.manageFolders) },
    },
    {
      method: 'DELETE',
      path: '/folders/:id',
      handler: 'folders.delete',
      config: { policies: withPermissions(ACTIONS.manageFolders) },
    },
    {
      method: 'GET',
      path: '/folders/:folderId/summary',
      handler: 'items.summary',
      config: { policies: withPermissions(ACTIONS.read) },
    },
    {
      method: 'GET',
      path: '/folders/:folderId/entries',
      handler: 'items.entries',
      config: { policies: withPermissions(ACTIONS.read) },
    },
    {
      method: 'GET',
      path: '/folders/:folderId/items',
      handler: 'items.list',
      config: { policies: withPermissions(ACTIONS.read) },
    },
    {
      method: 'GET',
      path: '/items/lookup',
      handler: 'items.lookup',
      config: { policies: withPermissions(ACTIONS.read) },
    },
    {
      method: 'PUT',
      path: '/items/move',
      handler: 'items.move',
      config: { policies: withPermissions(ACTIONS.moveItems) },
    },
    {
      method: 'PUT',
      path: '/items/reorder',
      handler: 'items.reorder',
      config: { policies: withPermissions(ACTIONS.moveItems) },
    },
    {
      method: 'GET',
      path: '/settings',
      handler: 'settings.get',
      config: { policies: withPermissions(ACTIONS.read) },
    },
    {
      method: 'PUT',
      path: '/settings',
      handler: 'settings.update',
      config: { policies: withPermissions(ACTIONS.settings) },
    },
    {
      method: 'GET',
      path: '/settings/orphans',
      handler: 'settings.orphans',
      config: { policies: withPermissions(ACTIONS.settings) },
    },
    {
      method: 'POST',
      path: '/settings/purge-orphans',
      handler: 'settings.purgeOrphans',
      config: { policies: withPermissions(ACTIONS.settings) },
    },
  ],
};
