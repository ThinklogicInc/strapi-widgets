/**
 * Folder and root listings, independent of Koa. Every read of entries goes through a
 * Content Manager `find` (see content-manager/find.ts), so what a user sees here is exactly what
 * the Content Manager would show them; this module only decides *which* entries and in what order.
 *
 * - The root of a type is its entries minus every placed entry (`documentId $notIn placed`).
 * - A folder is its placements in manual order. Its entries are fetched by id in chunks and paged
 *   in memory, so totals count entries the user can actually see (a placement whose entry has no
 *   version in the requested locale, or that a role condition hides, is not counted).
 * - The mixed root list merges the newest entries of every type by `updatedAt`.
 */
import { MAX_PAGE_SIZE, MAX_ROOT_WINDOW } from '../constants';
import type { ContentManagerFind, ContentManagerPage } from '../content-manager/find';
import { ValidationError } from '../utils/errors';
import {
  entryKey,
  type MixedEntry,
  mergeByUpdatedAtDesc,
  orderByKeys,
  type PageResult,
  paginate,
  toMixedEntry,
} from '../utils/mixed';
import type { FolderItemRecord } from '../utils/types';

export interface ListedType {
  uid: string;
  displayName: string;
  draftAndPublish: boolean;
  localized: boolean;
  /** Attribute shown in the mixed list's Name column. */
  nameField?: string;
}

export interface PlacementSource {
  listPlacedDocumentIds(contentType: string): Promise<string[]>;
  listOrderedDocumentIds(folderId: number, contentType: string): Promise<string[]>;
  findByFolder(folderId: number): Promise<FolderItemRecord[]>;
}

export interface ListingDeps {
  find: ContentManagerFind;
  placements: PlacementSource;
}

export interface MixedListOptions {
  search?: string;
  locale?: string;
  page: number;
  pageSize: number;
}

type Filters = unknown;

/** Adds a documentId constraint to Content Manager style filters (`{ $and: [...] }`). */
export const mergeDocumentIdFilter = (
  existing: Filters,
  constraint: { $in: string[] } | { $notIn: string[] }
) => {
  let and: unknown[] = [];
  if (existing && typeof existing === 'object') {
    const value = existing as { $and?: unknown[] };
    if (Array.isArray(value.$and)) {
      and = value.$and;
    } else if (Object.keys(existing as object).length > 0) {
      and = [existing];
    }
  }
  return { $and: [...and, { documentId: constraint }] };
};

export const hasUserFilters = (filters: Filters): boolean => {
  if (!filters || typeof filters !== 'object') {
    return false;
  }
  const and = (filters as { $and?: unknown[] }).$and;
  if (Array.isArray(and)) {
    return and.length > 0;
  }
  return Object.keys(filters as object).length > 0;
};

const pageOf = <T>(results: T[], page: number, pageSize: number, total: number): PageResult<T> => ({
  results,
  pagination: { page, pageSize, pageCount: Math.ceil(total / pageSize), total },
});

export const createListing = ({ find, placements }: ListingDeps) => {
  /** The root's filter for one type: everything that is not placed. */
  const rootFilters = async (uid: string, existing?: Filters) => {
    const placed = await placements.listPlacedDocumentIds(uid);
    if (placed.length === 0) {
      return existing;
    }
    return mergeDocumentIdFilter(existing, { $notIn: placed });
  };

  /** Fetches the given entries of one type, in chunks the Content Manager accepts. */
  const fetchByIds = async (
    uid: string,
    ids: string[],
    query: Record<string, unknown>
  ): Promise<any[]> => {
    const rows: any[] = [];
    for (let offset = 0; offset < ids.length; offset += MAX_PAGE_SIZE) {
      const chunk = ids.slice(offset, offset + MAX_PAGE_SIZE);
      const body = await find(uid, {
        ...query,
        filters: mergeDocumentIdFilter(query.filters, { $in: chunk }),
        page: 1,
        pageSize: chunk.length,
      });
      rows.push(...body.results);
    }
    return rows;
  };

  /** Fetches up to `needed` entries of one type, newest first. */
  const fetchNewest = async (
    uid: string,
    query: Record<string, unknown>,
    needed: number
  ): Promise<{ rows: any[]; total: number }> => {
    const rows: any[] = [];
    let total = 0;
    for (let page = 1; rows.length < needed; page += 1) {
      const pageSize = Math.min(MAX_PAGE_SIZE, needed - rows.length);
      const body = await find(uid, { ...query, sort: 'updatedAt:DESC', page, pageSize });
      total = body.pagination?.total ?? rows.length + body.results.length;
      rows.push(...body.results);
      if (body.results.length < pageSize || rows.length >= total) {
        break;
      }
    }
    return { rows, total };
  };

  const totalOf = (body: ContentManagerPage) => body.pagination?.total ?? body.results.length;

  return {
    fetchByIds,

    /** Number of entries of a type the user can see in a folder (or the root). */
    async countVisible(
      type: ListedType,
      folderId: number | null,
      locale?: string
    ): Promise<number> {
      const base = { page: 1, pageSize: 1, ...(locale && type.localized ? { locale } : {}) };
      if (folderId === null) {
        return totalOf(await find(type.uid, { ...base, filters: await rootFilters(type.uid) }));
      }
      const ids = await placements.listOrderedDocumentIds(folderId, type.uid);
      if (ids.length === 0) {
        return 0;
      }
      return totalOf(
        await find(type.uid, { ...base, filters: mergeDocumentIdFilter(undefined, { $in: ids }) })
      );
    },

    /**
     * One content type in a folder (or the root) with the Content Manager's own query options.
     * In a folder without search, filters or sort the manual order applies.
     */
    async listType(
      folderId: number | null,
      uid: string,
      query: Record<string, any>,
      page: number,
      pageSize: number
    ): Promise<ContentManagerPage> {
      if (folderId === null) {
        return find(uid, {
          ...query,
          page,
          pageSize,
          filters: await rootFilters(uid, query.filters),
        });
      }

      const ordered = await placements.listOrderedDocumentIds(folderId, uid);
      if (ordered.length === 0) {
        return pageOf([], page, pageSize, 0);
      }

      const manualOrder = !query._q && !hasUserFilters(query.filters) && !query.sort;
      if (!manualOrder) {
        return find(uid, {
          ...query,
          page,
          pageSize,
          filters: mergeDocumentIdFilter(query.filters, { $in: ordered }),
        });
      }

      const {
        filters: _filters,
        sort: _sort,
        _q,
        page: _page,
        pageSize: _pageSize,
        ...rest
      } = query;
      const rows = await fetchByIds(uid, ordered, rest);
      const sorted = orderByKeys(rows, (row) => String(row.documentId), ordered);
      return paginate(sorted, page, pageSize);
    },

    /**
     * One list across content types with the same columns. Folders keep their manual order;
     * the root is ordered by last edit. The root reads `page * pageSize` entries per type, so it
     * is capped at MAX_ROOT_WINDOW; beyond that, search or pick a single type.
     */
    async listMixed(
      folderId: number | null,
      types: ListedType[],
      { search, locale, page, pageSize }: MixedListOptions
    ): Promise<PageResult<MixedEntry>> {
      const baseQuery = (type: ListedType) => ({
        ...(search ? { _q: search } : {}),
        ...(locale && type.localized ? { locale } : {}),
      });
      const toRows = (type: ListedType, rows: any[]) =>
        rows.map((row) =>
          toMixedEntry(row, type.uid, type.displayName, type.nameField, type.draftAndPublish)
        );

      if (folderId === null) {
        const window = page * pageSize;
        if (window > MAX_ROOT_WINDOW) {
          throw new ValidationError(
            `The combined root list shows the ${MAX_ROOT_WINDOW} most recently edited entries. Search, or pick a content type to page further.`
          );
        }
        const lists: MixedEntry[][] = [];
        let total = 0;
        for (const type of types) {
          const filters = await rootFilters(type.uid);
          const { rows, total: typeTotal } = await fetchNewest(
            type.uid,
            { ...baseQuery(type), ...(filters ? { filters } : {}) },
            window
          );
          total += typeTotal;
          lists.push(toRows(type, rows));
        }
        const start = (page - 1) * pageSize;
        return pageOf(
          mergeByUpdatedAtDesc(lists).slice(start, start + pageSize),
          page,
          pageSize,
          total
        );
      }

      const typeByUid = new Map(types.map((type) => [type.uid, type]));
      const items = (await placements.findByFolder(folderId)).filter((item) =>
        typeByUid.has(item.contentType)
      );
      const idsByType = new Map<string, string[]>();
      for (const item of items) {
        idsByType.set(item.contentType, [
          ...(idsByType.get(item.contentType) ?? []),
          item.entryDocumentId,
        ]);
      }

      const entries: MixedEntry[] = [];
      for (const [uid, ids] of idsByType) {
        const type = typeByUid.get(uid)!;
        entries.push(...toRows(type, await fetchByIds(uid, ids, baseQuery(type))));
      }

      const order = items.map((item) => entryKey(item.contentType, item.entryDocumentId));
      const ordered = orderByKeys(
        entries,
        (entry) => entryKey(entry.contentType, entry.documentId),
        order
      );
      return paginate(ordered, page, pageSize);
    },
  };
};

export type Listing = ReturnType<typeof createListing>;
