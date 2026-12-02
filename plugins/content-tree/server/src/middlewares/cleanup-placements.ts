import type { Core } from '@strapi/strapi';

import { FOLDER_ITEM_UID, FOLDER_UID, PLUGIN_ID } from '../constants';

const OWN_UIDS = new Set<string>([FOLDER_UID, FOLDER_ITEM_UID]);

/**
 * Document service middleware: when a document is deleted (Content Manager, bulk delete,
 * Content API, custom code), drop its folder placement so nothing dangles.
 *
 * A `delete` with a `locale` removes only that locale. The placement belongs to the document, so
 * it is removed only when no row of the document is left in any locale.
 */
export const createPlacementCleanup =
  (strapi: Core.Strapi) => async (context: any, next: () => Promise<unknown>) => {
    const result = await next();

    if (context.action !== 'delete') {
      return result;
    }

    const uid: string | undefined = context.uid ?? context.contentType?.uid;
    const documentId: string | undefined = context.params?.documentId;
    if (!uid || !documentId || OWN_UIDS.has(uid)) {
      return result;
    }

    try {
      const remaining = await strapi.db.query(uid as any).count({ where: { documentId } });
      if (remaining === 0) {
        await strapi
          .plugin(PLUGIN_ID)
          .service('items')
          .removeForEntry({ contentType: uid, documentId });
      }
    } catch (error) {
      strapi.log.warn(
        `[content-tree] could not remove placement of deleted entry ${uid} ${documentId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    return result;
  };
