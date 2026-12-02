import { describe, expect, it } from 'vitest';
import {
  assertContentTypeUid,
  assertDocumentId,
  clampPageSize,
  normalizeFolderName,
  parseEntryRefs,
  parseFolderId,
  parseOrder,
  parsePage,
} from './validation';

describe('validation utils', () => {
  describe('normalizeFolderName', () => {
    it('trims and collapses whitespace', () => {
      expect(normalizeFolderName('  Legal   Docs ')).toBe('Legal Docs');
    });

    it('rejects empty, non-string and overlong names', () => {
      expect(() => normalizeFolderName('   ')).toThrow('Folder name is required');
      expect(() => normalizeFolderName(42)).toThrow('Folder name is required');
      expect(() => normalizeFolderName('x'.repeat(121))).toThrow('at most 120');
    });
  });

  describe('parseFolderId', () => {
    it('parses positive integers and treats "root" as null when allowed', () => {
      expect(parseFolderId('7')).toBe(7);
      expect(parseFolderId(7)).toBe(7);
      expect(parseFolderId('root', { allowNull: true })).toBeNull();
      expect(parseFolderId(null, { allowNull: true })).toBeNull();
    });

    it('rejects missing ids unless null is allowed, and rejects non-positive values', () => {
      expect(() => parseFolderId(undefined)).toThrow('Folder id is required');
      expect(() => parseFolderId('0')).toThrow('positive integer');
      expect(() => parseFolderId('abc')).toThrow('positive integer');
      expect(() => parseFolderId('1.5')).toThrow('positive integer');
    });
  });

  describe('identifiers', () => {
    it('accepts valid content type uids and document ids', () => {
      expect(assertContentTypeUid('api::page.page')).toBe('api::page.page');
      expect(assertContentTypeUid('plugin::users-permissions.user')).toBe(
        'plugin::users-permissions.user'
      );
      expect(assertDocumentId('abc123XYZ_-')).toBe('abc123XYZ_-');
    });

    it('rejects injection-shaped values', () => {
      expect(() => assertContentTypeUid("api::page.page'; DROP TABLE")).toThrow(
        'Invalid content type uid'
      );
      expect(() => assertContentTypeUid('')).toThrow();
      expect(() => assertDocumentId('a b')).toThrow('Invalid document id');
      expect(() => assertDocumentId({ $ne: null })).toThrow('Invalid document id');
    });
  });

  describe('parseEntryRefs', () => {
    it('returns validated refs', () => {
      expect(parseEntryRefs([{ contentType: 'api::page.page', documentId: 'doc1' }], 10)).toEqual([
        { contentType: 'api::page.page', documentId: 'doc1' },
      ]);
    });

    it('rejects empty lists, oversized lists and duplicates', () => {
      expect(() => parseEntryRefs([], 10)).toThrow('At least one entry');
      expect(() => parseEntryRefs('nope', 10)).toThrow('At least one entry');
      expect(() =>
        parseEntryRefs(
          [
            { contentType: 'api::page.page', documentId: 'a' },
            { contentType: 'api::page.page', documentId: 'b' },
          ],
          1
        )
      ).toThrow('At most 1');
      expect(() =>
        parseEntryRefs(
          [
            { contentType: 'api::page.page', documentId: 'a' },
            { contentType: 'api::page.page', documentId: 'a' },
          ],
          10
        )
      ).toThrow('Duplicate');
    });
  });

  describe('paging', () => {
    it('clamps page size to the maximum and falls back on invalid input', () => {
      expect(clampPageSize('500', 10, 100)).toBe(100);
      expect(clampPageSize('25', 10, 100)).toBe(25);
      expect(clampPageSize('0', 10, 100)).toBe(10);
      expect(clampPageSize('abc', 10, 100)).toBe(10);
    });

    it('parses pages and orders', () => {
      expect(parsePage('3')).toBe(3);
      expect(parsePage('-1')).toBe(1);
      expect(parseOrder('2')).toBe(2);
      expect(() => parseOrder('-1')).toThrow('non-negative');
    });
  });
});
