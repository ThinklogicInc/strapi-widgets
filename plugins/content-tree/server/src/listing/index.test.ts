import { describe, expect, it } from 'vitest';
import { MAX_ROOT_WINDOW } from '../constants';
import type { ContentManagerFind } from '../content-manager/find';
import type { FolderItemRecord } from '../utils/types';
import { createListing, type ListedType, mergeDocumentIdFilter } from './index';

const PAGE = 'api::page.page';
const ARTICLE = 'api::article.article';

interface Row {
  documentId: string;
  title: string;
  updatedAt: string;
  locale?: string;
}

/**
 * A stand-in for the Content Manager `find`: documentId `$in`/`$notIn` inside `$and`, `_q` on
 * the title, `locale`, `sort=updatedAt:DESC` and page/pageSize, with a pagination total.
 */
const fakeFind = (rowsByType: Record<string, Row[]>) => {
  const calls: Array<{ uid: string; query: Record<string, any> }> = [];
  const find: ContentManagerFind = async (uid, query: Record<string, any>) => {
    calls.push({ uid, query });
    let rows = [...(rowsByType[uid] ?? [])];
    for (const clause of query.filters?.$and ?? []) {
      const constraint = clause.documentId;
      if (constraint?.$in) rows = rows.filter((row) => constraint.$in.includes(row.documentId));
      if (constraint?.$notIn)
        rows = rows.filter((row) => !constraint.$notIn.includes(row.documentId));
      if (clause.title?.$eq) rows = rows.filter((row) => row.title === clause.title.$eq);
    }
    if (query._q) rows = rows.filter((row) => row.title.includes(query._q));
    if (query.locale) rows = rows.filter((row) => !row.locale || row.locale === query.locale);
    if (query.sort === 'updatedAt:DESC')
      rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 10);
    return {
      results: rows.slice((page - 1) * pageSize, page * pageSize),
      pagination: {
        page,
        pageSize,
        pageCount: Math.ceil(rows.length / pageSize),
        total: rows.length,
      },
    };
  };
  return { find, calls };
};

const row = (documentId: string, minute: number, extra: Partial<Row> = {}): Row => ({
  documentId,
  title: documentId,
  updatedAt: `2026-09-30T10:${String(minute).padStart(2, '0')}:00.000Z`,
  ...extra,
});

const placementsOf = (items: Array<[number, string, string]>) => {
  const records: FolderItemRecord[] = items.map(
    ([folderId, contentType, entryDocumentId], index) => ({
      id: index + 1,
      folder: { id: folderId },
      contentType,
      entryDocumentId,
      order: index,
    })
  );
  return {
    listPlacedDocumentIds: async (uid: string) =>
      records.filter((r) => r.contentType === uid).map((r) => r.entryDocumentId),
    listOrderedDocumentIds: async (folderId: number, uid: string) =>
      records
        .filter((r) => r.folder?.id === folderId && r.contentType === uid)
        .map((r) => r.entryDocumentId),
    findByFolder: async (folderId: number) => records.filter((r) => r.folder?.id === folderId),
  };
};

const types: ListedType[] = [
  { uid: PAGE, displayName: 'Page', draftAndPublish: false, localized: false, nameField: 'title' },
  {
    uid: ARTICLE,
    displayName: 'Article',
    draftAndPublish: true,
    localized: true,
    nameField: 'title',
  },
];

describe('listing', () => {
  const rows = {
    [PAGE]: [row('p1', 1), row('p2', 2), row('p3', 3)],
    [ARTICLE]: [row('a1', 4, { locale: 'en' }), row('a2', 5, { locale: 'fr' })],
  };
  // folder 1 holds, in this manual order: a1, p2, p1
  const placements = placementsOf([
    [1, ARTICLE, 'a1'],
    [1, PAGE, 'p2'],
    [1, PAGE, 'p1'],
  ]);

  it('merges existing filters and a documentId constraint under $and', () => {
    expect(mergeDocumentIdFilter({ $and: [{ title: { $eq: 'x' } }] }, { $in: ['a'] })).toEqual({
      $and: [{ title: { $eq: 'x' } }, { documentId: { $in: ['a'] } }],
    });
    expect(mergeDocumentIdFilter({ title: { $eq: 'x' } }, { $notIn: ['a'] })).toEqual({
      $and: [{ title: { $eq: 'x' } }, { documentId: { $notIn: ['a'] } }],
    });
    expect(mergeDocumentIdFilter(undefined, { $in: ['a'] })).toEqual({
      $and: [{ documentId: { $in: ['a'] } }],
    });
  });

  describe('listMixed', () => {
    it('keeps the manual order across content types in a folder', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      const result = await listing.listMixed(1, types, { page: 1, pageSize: 10 });
      expect(result.results.map((entry) => entry.documentId)).toEqual(['a1', 'p2', 'p1']);
      expect(result.results[0]).toMatchObject({ typeName: 'Article', name: 'a1', status: 'draft' });
      expect(result.results[1]).toMatchObject({ typeName: 'Page', status: null });
      expect(result.pagination).toEqual({ page: 1, pageSize: 10, pageCount: 1, total: 3 });
    });

    it('counts only entries the user can see, for example in another locale', async () => {
      const listing = createListing({
        ...fakeFind({ ...rows, [ARTICLE]: [row('a1', 4, { locale: 'en' })] }),
        placements,
      });
      const result = await listing.listMixed(1, types, { page: 1, pageSize: 10, locale: 'fr' });
      expect(result.results.map((entry) => entry.documentId)).toEqual(['p2', 'p1']);
      expect(result.pagination.total).toBe(2);
    });

    it('searches a folder across types and pages the matches', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      const result = await listing.listMixed(1, types, { page: 1, pageSize: 1, search: 'p' });
      expect(result.results.map((entry) => entry.documentId)).toEqual(['p2']);
      expect(result.pagination).toEqual({ page: 1, pageSize: 1, pageCount: 2, total: 2 });
    });

    it('lists the root newest first, excluding placed entries, with a combined total', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      const result = await listing.listMixed(null, types, { page: 1, pageSize: 10 });
      expect(result.results.map((entry) => entry.documentId)).toEqual(['a2', 'p3']);
      expect(result.pagination.total).toBe(2);
    });

    it('refuses to page the combined root list beyond the window', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      await expect(
        listing.listMixed(null, types, { page: MAX_ROOT_WINDOW / 100 + 1, pageSize: 100 })
      ).rejects.toThrow('most recently edited');
    });

    it('fetches large folders in chunks the Content Manager accepts', async () => {
      const many = Array.from({ length: 250 }, (_, index) => row(`p${index}`, index % 60));
      const big = placementsOf(
        many.map((r) => [2, PAGE, r.documentId] as [number, string, string])
      );
      const { find, calls } = fakeFind({ [PAGE]: many });
      const result = await createListing({ find, placements: big }).listMixed(2, [types[0]], {
        page: 3,
        pageSize: 100,
      });
      expect(result.results).toHaveLength(50);
      expect(result.results[0].documentId).toBe('p200');
      expect(calls.map((call) => call.query.pageSize)).toEqual([100, 100, 50]);
    });
  });

  describe('listType', () => {
    it('applies the manual order and pages in memory when no search, filter or sort is set', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      const first = await listing.listType(1, PAGE, {}, 1, 1);
      const second = await listing.listType(1, PAGE, {}, 2, 1);
      expect(first.results.map((r) => r.documentId)).toEqual(['p2']);
      expect(second.results.map((r) => r.documentId)).toEqual(['p1']);
      expect(second.pagination).toMatchObject({ total: 2, pageCount: 2 });
    });

    it('hands search and filters to the Content Manager, limited to the folder', async () => {
      const { find, calls } = fakeFind(rows);
      const listing = createListing({ find, placements });
      const result = await listing.listType(
        1,
        PAGE,
        { filters: { $and: [{ title: { $eq: 'p1' } }] } },
        1,
        10
      );
      expect(result.results.map((r) => r.documentId)).toEqual(['p1']);
      expect(calls[0].query.filters.$and[1]).toEqual({ documentId: { $in: ['p2', 'p1'] } });
    });

    it('lists the root as everything that is not placed', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      const result = await listing.listType(null, PAGE, {}, 1, 10);
      expect(result.results.map((r) => r.documentId)).toEqual(['p3']);
    });

    it('returns an empty page for a folder without entries of the type', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      expect(await listing.listType(9, PAGE, {}, 1, 10)).toEqual({
        results: [],
        pagination: { page: 1, pageSize: 10, pageCount: 0, total: 0 },
      });
    });
  });

  describe('countVisible', () => {
    it('counts the root and folders as the Content Manager would', async () => {
      const listing = createListing({ ...fakeFind(rows), placements });
      expect(await listing.countVisible(types[0], null)).toBe(1);
      expect(await listing.countVisible(types[0], 1)).toBe(2);
      expect(await listing.countVisible(types[1], 1, 'fr')).toBe(0);
      expect(await listing.countVisible(types[1], 7)).toBe(0);
    });
  });
});
