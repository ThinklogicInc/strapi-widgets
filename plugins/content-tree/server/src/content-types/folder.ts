import { FOLDER_ITEM_UID, FOLDER_UID, MAX_FOLDER_NAME_LENGTH } from '../constants';

/**
 * A user-created folder. Hidden from the Content Manager, the Content-Type Builder
 * and the Content API; only reachable through the plugin's admin routes.
 */
export default {
  schema: {
    kind: 'collectionType',
    collectionName: 'content_tree_folders',
    info: {
      singularName: 'folder',
      pluralName: 'folders',
      displayName: 'Content Tree Folder',
      description: 'Folders that organize content entries',
    },
    options: {
      draftAndPublish: false,
    },
    pluginOptions: {
      'content-manager': { visible: false },
      'content-type-builder': { visible: false },
    },
    attributes: {
      name: {
        type: 'string',
        required: true,
        minLength: 1,
        maxLength: MAX_FOLDER_NAME_LENGTH,
      },
      /** Materialized path of ancestor ids ending with this folder's id, e.g. "/3/7". */
      path: {
        type: 'string',
        required: true,
      },
      order: {
        type: 'integer',
        default: 0,
      },
      parent: {
        type: 'relation',
        relation: 'manyToOne',
        target: FOLDER_UID,
        inversedBy: 'children',
        useJoinTable: false,
      },
      children: {
        type: 'relation',
        relation: 'oneToMany',
        target: FOLDER_UID,
        mappedBy: 'parent',
      },
      items: {
        type: 'relation',
        relation: 'oneToMany',
        target: FOLDER_ITEM_UID,
        mappedBy: 'folder',
      },
    },
    indexes: [
      {
        name: 'content_tree_folders_path_index',
        columns: ['path'],
        type: 'unique',
      },
    ],
  },
};
