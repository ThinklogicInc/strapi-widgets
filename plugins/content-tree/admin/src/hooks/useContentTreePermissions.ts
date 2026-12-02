import { useRBAC } from '@strapi/strapi/admin';

import { PERMISSIONS } from '../constants';

/**
 * `useRBAC` derives an action name from the last segment of each permission action:
 * `plugin::content-tree.read` → `canRead`, `plugin::content-tree.folders.manage` → `canManage`,
 * `plugin::content-tree.items.move` → `canMove`, `plugin::content-tree.settings` → `canSettings`.
 */
export const useContentTreePermissions = () => {
  const { allowedActions, isLoading } = useRBAC([
    ...PERMISSIONS.read,
    ...PERMISSIONS.manageFolders,
    ...PERMISSIONS.moveItems,
    ...PERMISSIONS.settings,
  ]);

  return {
    isLoading,
    canRead: Boolean(allowedActions.canRead),
    canManageFolders: Boolean(allowedActions.canManage),
    canMoveItems: Boolean(allowedActions.canMove),
    canChangeSettings: Boolean(allowedActions.canSettings),
  };
};
