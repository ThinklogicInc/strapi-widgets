import { adminApi } from '@strapi/strapi/admin';

import { PLUGIN_ID } from '../pluginId';

import type {
  ContentTreeSettings,
  EntryRef,
  FolderNode,
  FolderRecord,
  FolderSummary,
  ItemsQuery,
  ItemsResponse,
  MixedEntriesQuery,
  MixedEntriesResponse,
  OrphanReport,
  PlacementLookup,
} from '../types';

const BASE = `/${PLUGIN_ID}`;

const TAGS = {
  folders: 'ContentTreeFolders',
  summary: 'ContentTreeSummary',
  items: 'ContentTreeItems',
  placement: 'ContentTreePlacement',
  settings: 'ContentTreeSettings',
  orphans: 'ContentTreeOrphans',
} as const;

type Data<T> = { data: T };

export const folderIdParam = (folderId: number | null | undefined) =>
  folderId === null || folderId === undefined ? 'root' : String(folderId);

const contentTreeApi = adminApi
  .enhanceEndpoints({ addTagTypes: Object.values(TAGS) })
  .injectEndpoints({
    endpoints: (builder) => ({
      getContentTreeFolders: builder.query<FolderNode[], void>({
        query: () => ({ url: `${BASE}/folders`, method: 'GET' }),
        transformResponse: (response: Data<FolderNode[]>) => response.data,
        providesTags: [TAGS.folders],
      }),

      getContentTreeFolderSummary: builder.query<
        FolderSummary,
        { folderId: number | null; locale?: string }
      >({
        query: ({ folderId, locale }) => ({
          url: `${BASE}/folders/${folderIdParam(folderId)}/summary`,
          method: 'GET',
          config: { params: locale ? { locale } : {} },
        }),
        transformResponse: (response: Data<FolderSummary>) => response.data,
        providesTags: (_result, _error, { folderId }) => [
          TAGS.summary,
          { type: TAGS.summary, id: folderIdParam(folderId) },
        ],
      }),

      getContentTreeFolderItems: builder.query<
        ItemsResponse,
        { folderId: number | null; type: string; params: ItemsQuery }
      >({
        query: ({ folderId, type, params }) => ({
          url: `${BASE}/folders/${folderIdParam(folderId)}/items`,
          method: 'GET',
          config: { params: { type, ...params } },
        }),
        providesTags: (_result, _error, { folderId, type }) => [
          TAGS.items,
          { type: TAGS.items, id: `${folderIdParam(folderId)}:${type}` },
        ],
      }),

      getContentTreeFolderEntries: builder.query<
        MixedEntriesResponse,
        { folderId: number | null; params: MixedEntriesQuery }
      >({
        query: ({ folderId, params }) => ({
          url: `${BASE}/folders/${folderIdParam(folderId)}/entries`,
          method: 'GET',
          config: { params },
        }),
        providesTags: (_result, _error, { folderId }) => [
          TAGS.items,
          { type: TAGS.items, id: `${folderIdParam(folderId)}:*` },
        ],
      }),

      lookupContentTreePlacement: builder.query<PlacementLookup, EntryRef>({
        query: ({ contentType, documentId }) => ({
          url: `${BASE}/items/lookup`,
          method: 'GET',
          config: { params: { contentType, documentId } },
        }),
        transformResponse: (response: Data<PlacementLookup>) => response.data,
        providesTags: (_result, _error, { contentType, documentId }) => [
          TAGS.placement,
          { type: TAGS.placement, id: `${contentType}:${documentId}` },
        ],
      }),

      getContentTreeSettings: builder.query<ContentTreeSettings, void>({
        query: () => ({ url: `${BASE}/settings`, method: 'GET' }),
        transformResponse: (response: Data<ContentTreeSettings>) => response.data,
        providesTags: [TAGS.settings],
      }),

      updateContentTreeSettings: builder.mutation<
        Pick<ContentTreeSettings, 'contentTypes' | 'maxDepth'>,
        Pick<ContentTreeSettings, 'contentTypes' | 'maxDepth'>
      >({
        query: (data) => ({ url: `${BASE}/settings`, method: 'PUT', data }),
        transformResponse: (
          response: Data<Pick<ContentTreeSettings, 'contentTypes' | 'maxDepth'>>
        ) => response.data,
        // Participating types change what every list, count and panel shows.
        invalidatesTags: Object.values(TAGS),
      }),

      getContentTreeOrphans: builder.query<OrphanReport, void>({
        query: () => ({ url: `${BASE}/settings/orphans`, method: 'GET' }),
        transformResponse: (response: Data<OrphanReport>) => response.data,
        providesTags: [TAGS.orphans],
      }),

      purgeContentTreeOrphans: builder.mutation<{ removed: number }, void>({
        query: () => ({ url: `${BASE}/settings/purge-orphans`, method: 'POST' }),
        transformResponse: (response: Data<{ removed: number }>) => response.data,
        invalidatesTags: [TAGS.orphans, TAGS.settings, TAGS.folders, TAGS.summary],
      }),

      createContentTreeFolder: builder.mutation<
        FolderRecord,
        { name: string; parentId: number | null }
      >({
        query: (data) => ({ url: `${BASE}/folders`, method: 'POST', data }),
        transformResponse: (response: Data<FolderRecord>) => response.data,
        invalidatesTags: [TAGS.folders, TAGS.summary],
      }),

      updateContentTreeFolder: builder.mutation<
        FolderRecord,
        { id: number; name?: string; parentId?: number | null; order?: number }
      >({
        query: ({ id, ...data }) => ({ url: `${BASE}/folders/${id}`, method: 'PUT', data }),
        transformResponse: (response: Data<FolderRecord>) => response.data,
        invalidatesTags: [TAGS.folders, TAGS.summary, TAGS.placement],
      }),

      deleteContentTreeFolder: builder.mutation<FolderRecord, { id: number }>({
        query: ({ id }) => ({ url: `${BASE}/folders/${id}`, method: 'DELETE' }),
        transformResponse: (response: Data<FolderRecord>) => response.data,
        invalidatesTags: [TAGS.folders, TAGS.summary, TAGS.items, TAGS.placement],
      }),

      moveContentTreeItems: builder.mutation<
        { moved: number },
        { entries: EntryRef[]; targetFolderId: number | null }
      >({
        query: (data) => ({ url: `${BASE}/items/move`, method: 'PUT', data }),
        transformResponse: (response: Data<{ moved: number }>) => response.data,
        invalidatesTags: [TAGS.folders, TAGS.summary, TAGS.items, TAGS.placement],
      }),

      reorderContentTreeItems: builder.mutation<
        { ok: boolean },
        { folderId: number; entries: EntryRef[] }
      >({
        query: (data) => ({ url: `${BASE}/items/reorder`, method: 'PUT', data }),
        transformResponse: (response: Data<{ ok: boolean }>) => response.data,
        invalidatesTags: [TAGS.items],
      }),
    }),
    overrideExisting: false,
  });

export const {
  useGetContentTreeFoldersQuery,
  useGetContentTreeFolderSummaryQuery,
  useGetContentTreeFolderItemsQuery,
  useGetContentTreeFolderEntriesQuery,
  useLookupContentTreePlacementQuery,
  useGetContentTreeSettingsQuery,
  useUpdateContentTreeSettingsMutation,
  useLazyGetContentTreeOrphansQuery,
  usePurgeContentTreeOrphansMutation,
  useCreateContentTreeFolderMutation,
  useUpdateContentTreeFolderMutation,
  useDeleteContentTreeFolderMutation,
  useMoveContentTreeItemsMutation,
  useReorderContentTreeItemsMutation,
} = contentTreeApi;

export { contentTreeApi };
