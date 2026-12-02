import { PLUGIN_ID } from './pluginId';

export const ACTIONS = {
  read: `plugin::${PLUGIN_ID}.read`,
  manageFolders: `plugin::${PLUGIN_ID}.folders.manage`,
  moveItems: `plugin::${PLUGIN_ID}.items.move`,
  settings: `plugin::${PLUGIN_ID}.settings`,
} as const;

/**
 * `subject: null` must be spelled out: the admin matches stored permissions with strict equality on
 * `subject`, so `{ action }` alone never matches and shows the no-permissions page.
 */
export const PERMISSIONS = {
  read: [{ action: ACTIONS.read, subject: null }],
  manageFolders: [{ action: ACTIONS.manageFolders, subject: null }],
  moveItems: [{ action: ACTIONS.moveItems, subject: null }],
  settings: [{ action: ACTIONS.settings, subject: null }],
};

export const CM_READ_ACTION = 'plugin::content-manager.explorer.read';

export const DEFAULT_PAGE_SIZE = 10;
export const PAGE_SIZE_OPTIONS = ['10', '20', '50', '100'];

export const EXPANDED_FOLDERS_STORAGE_KEY = `${PLUGIN_ID}:expanded-folders`;

/** Query param the Content Manager create form carries so the new entry lands in a folder. */
export const FOLDER_QUERY_PLUGIN_KEY = PLUGIN_ID;
