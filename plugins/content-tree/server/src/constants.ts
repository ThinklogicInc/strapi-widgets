export const PLUGIN_ID = 'content-tree';

export const FOLDER_UID = 'plugin::content-tree.folder';
export const FOLDER_ITEM_UID = 'plugin::content-tree.folder-item';

/** Admin permission actions registered by the plugin. */
export const ACTIONS = {
  read: 'plugin::content-tree.read',
  manageFolders: 'plugin::content-tree.folders.manage',
  moveItems: 'plugin::content-tree.items.move',
  settings: 'plugin::content-tree.settings',
} as const;

/** Content Manager read action, used to hide types the user cannot read. */
export const CM_READ_ACTION = 'plugin::content-manager.explorer.read';

export const DEFAULT_MAX_DEPTH = 3;
export const MIN_MAX_DEPTH = 1;
/**
 * Ceiling for the configurable depth. The materialized `path` column is a 255-character string,
 * which leaves room for 20 ids of up to 11 digits; the admin keeps deep branches usable with a
 * horizontally scrolling tree and a collapsed breadcrumb (see docs/03, "Behaviour details").
 */
export const MAX_MAX_DEPTH = 20;

export const MAX_FOLDER_NAME_LENGTH = 120;
export const MAX_FOLDERS = 5000;
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 10;
export const MAX_MOVE_BATCH = 200;
/** Deepest position (page x pageSize) the combined root list serves; see listing/index.ts. */
export const MAX_ROOT_WINDOW = 2000;

export const STORE_SETTINGS_KEY = 'settings';
