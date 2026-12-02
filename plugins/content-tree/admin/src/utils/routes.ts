import { FOLDER_QUERY_PLUGIN_KEY } from '../constants';
import { PLUGIN_ID } from '../pluginId';

/** Route of a folder inside the plugin (relative to the admin router). */
export const folderRoute = (folderId: number | null, search?: string): string => {
  const base =
    folderId === null ? `/plugins/${PLUGIN_ID}` : `/plugins/${PLUGIN_ID}/folders/${folderId}`;
  return search ? `${base}?${search}` : base;
};

const localeSearch = (locale?: string | null) =>
  locale ? `plugins[i18n][locale]=${encodeURIComponent(locale)}` : '';

/** Content Manager edit view of an entry. */
export const editEntryRoute = (uid: string, documentId: string, locale?: string | null): string => {
  const search = localeSearch(locale);
  return `/content-manager/collection-types/${uid}/${documentId}${search ? `?${search}` : ''}`;
};

/** Content Manager create form, carrying the target folder so the new entry lands in it. */
export const createEntryRoute = (
  uid: string,
  folderId: number | null,
  locale?: string | null
): string => {
  const parts = [localeSearch(locale)];
  if (folderId !== null) {
    parts.push(`plugins[${FOLDER_QUERY_PLUGIN_KEY}][folderId]=${folderId}`);
  }
  const search = parts.filter(Boolean).join('&');
  return `/content-manager/collection-types/${uid}/create${search ? `?${search}` : ''}`;
};

/** Reads the folder id the create form was opened with, if any. */
export const readPendingFolderId = (query: any): number | null => {
  const raw = query?.plugins?.[FOLDER_QUERY_PLUGIN_KEY]?.folderId;
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
};
