/**
 * The only file that imports the Content Manager's `unstable_` hooks. If a future Strapi
 * release renames them, this adapter is the single place to update.
 */

import type { ListFieldLayout, ListLayout } from '@strapi/content-manager/strapi-admin';
import {
  DocumentStatus,
  unstable_useDocument,
  unstable_useDocumentLayout,
} from '@strapi/content-manager/strapi-admin';

export type { ListFieldLayout, ListLayout };

export interface ContentTypeSchema {
  uid: string;
  kind: string;
  info: { displayName: string; singularName?: string; pluralName?: string };
  attributes: Record<string, any>;
  options?: { draftAndPublish?: boolean; [key: string]: unknown };
  pluginOptions?: Record<string, any>;
}

/** List layout (columns, metadata and settings) of a content type as configured in "Configure the view". */
export const useListLayout = (
  uid: string
): { list: ListLayout; isLoading: boolean; error?: unknown } => {
  const { list, isLoading, error } = unstable_useDocumentLayout(uid);
  return { list, isLoading, error };
};

/** Schema of a content type from the Content Manager cache, without fetching any document. */
export const useContentTypeSchema = (
  uid: string
): { schema?: ContentTypeSchema; isLoading: boolean } => {
  const { schema, isLoading } = unstable_useDocument(
    { collectionType: 'collection-types', model: uid },
    { skip: true }
  );
  return { schema: schema as unknown as ContentTypeSchema | undefined, isLoading };
};

export { DocumentStatus };
