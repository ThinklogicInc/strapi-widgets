import { describe, expect, it } from 'vitest';
import {
  displayUser,
  mergeByUpdatedAtDesc,
  orderByKeys,
  paginate,
  resolveName,
  toMixedEntry,
} from './mixed';

const entry = (documentId: string, updatedAt: string | null, name = documentId) => ({
  contentType: 'api::page.page',
  typeName: 'Page',
  documentId,
  name,
  status: null,
  updatedAt,
  updatedBy: null,
  locale: null,
});

describe('mixed list helpers', () => {
  describe('resolveName', () => {
    it('uses the configured field first, then common fallbacks', () => {
      expect(resolveName({ headline: 'H', title: 'T' }, 'headline')).toBe('H');
      expect(resolveName({ title: 'T', name: 'N' }, 'missing')).toBe('T');
      expect(resolveName({ name: 'N' }, undefined)).toBe('N');
      expect(resolveName({ documentId: 'abc', id: 3 }, undefined)).toBe('abc');
    });

    it('skips empty values and reads a nested name from relation-like values', () => {
      expect(resolveName({ title: '', slug: 'my-page' }, 'title')).toBe('my-page');
      expect(resolveName({ owner: { name: 'Owner' } }, 'owner')).toBe('Owner');
      expect(resolveName({}, undefined)).toBe('');
    });
  });

  describe('displayUser', () => {
    it('formats admin users like the Content Manager', () => {
      expect(displayUser({ firstname: 'Ada', lastname: 'Lovelace' })).toBe('Ada Lovelace');
      expect(displayUser({ firstname: '', username: 'ada' })).toBe('ada');
      expect(displayUser({ email: 'ada@example.com' })).toBe('ada@example.com');
      expect(displayUser(null)).toBeNull();
    });
  });

  describe('toMixedEntry', () => {
    it('maps a Content Manager row to the common columns', () => {
      const row = {
        documentId: 'doc1',
        title: 'Hello',
        status: 'published',
        updatedAt: '2026-09-30T10:00:00.000Z',
        updatedBy: { firstname: 'Ada', lastname: 'Lovelace' },
        locale: 'en',
      };
      expect(toMixedEntry(row, 'api::article.article', 'Article', 'title', true)).toEqual({
        contentType: 'api::article.article',
        typeName: 'Article',
        documentId: 'doc1',
        name: 'Hello',
        status: 'published',
        updatedAt: '2026-09-30T10:00:00.000Z',
        updatedBy: 'Ada Lovelace',
        locale: 'en',
      });
      expect(
        toMixedEntry({ documentId: 'd' }, 'api::page.page', 'Page', 'title', false).status
      ).toBeNull();
    });
  });

  it('merges lists by last edited, newest first', () => {
    const merged = mergeByUpdatedAtDesc([
      [entry('a', '2026-09-30T10:00:00Z'), entry('b', '2026-09-28T10:00:00Z')],
      [entry('c', '2026-09-29T10:00:00Z'), entry('d', null)],
    ]);
    expect(merged.map((e) => e.documentId)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('orders by an explicit key list and keeps unknown keys last in their original order', () => {
    const items = [entry('x', null), entry('a', null), entry('b', null), entry('y', null)];
    const ordered = orderByKeys(items, (e) => e.documentId, ['b', 'a']);
    expect(ordered.map((e) => e.documentId)).toEqual(['b', 'a', 'x', 'y']);
  });

  it('paginates with correct metadata', () => {
    const items = Array.from({ length: 23 }, (_, i) => i);
    expect(paginate(items, 3, 10)).toEqual({
      results: [20, 21, 22],
      pagination: { page: 3, pageSize: 10, pageCount: 3, total: 23 },
    });
    expect(paginate([], 1, 10).pagination).toEqual({
      page: 1,
      pageSize: 10,
      pageCount: 0,
      total: 0,
    });
  });
});
