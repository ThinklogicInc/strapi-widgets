import { FOLDER_UID } from '../constants';

/**
 * The placement of one content entry (identified by content type uid and document id)
 * inside one folder. An entry without a folder item lives in the virtual root.
 */
export default {
  schema: {
    kind: 'collectionType',
    collectionName: 'content_tree_folder_items',
    info: {
      singularName: 'folder-item',
      pluralName: 'folder-items',
      displayName: 'Content Tree Folder Item',
      description: 'Placement of a content entry inside a folder',
    },
    options: {
      draftAndPublish: false,
    },
    pluginOptions: {
      'content-manager': { visible: false },
      'content-type-builder': { visible: false },
    },
    attributes: {
      folder: {
        type: 'relation',
        relation: 'manyToOne',
        target: FOLDER_UID,
        inversedBy: 'items',
        // A real `folder_id` column instead of a join table: cheaper counts and a plain FK.
        useJoinTable: false,
      },
      /** Content type uid of the placed entry, e.g. "api::page.page". */
      contentType: {
        type: 'string',
        required: true,
        maxLength: 255,
      },
      /** Document id of the placed entry (locale agnostic). */
      entryDocumentId: {
        type: 'string',
        required: true,
        maxLength: 255,
      },
      order: {
        type: 'integer',
        default: 0,
      },
    },
    // The `folder` relation column gets its own foreign-key index from Strapi.
    indexes: [
      {
        name: 'content_tree_folder_items_entry_unique',
        columns: ['content_type', 'entry_document_id'],
        type: 'unique',
      },
    ],
  },
};
