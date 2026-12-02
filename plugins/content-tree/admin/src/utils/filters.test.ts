import { describe, expect, it } from 'vitest';
import { buildFilterOptions, getOperators, getReadableFields } from './filters';

const formatMessage = ({ defaultMessage }: { id: string; defaultMessage: string }) =>
  defaultMessage;

describe('filter utils', () => {
  describe('getOperators', () => {
    it('offers the Content Manager operator set per attribute type', () => {
      expect(getOperators(formatMessage, 'string').map((o) => o.value)).toEqual([
        '$eq',
        '$ne',
        '$null',
        '$notNull',
        '$eqi',
        '$nei',
        '$contains',
        '$containsi',
        '$notContains',
        '$notContainsi',
        '$startsWith',
        '$startsWithi',
        '$endsWith',
        '$endsWithi',
      ]);
      expect(getOperators(formatMessage, 'integer').map((o) => o.value)).toEqual([
        '$eq',
        '$ne',
        '$null',
        '$notNull',
        '$gt',
        '$gte',
        '$lt',
        '$lte',
      ]);
      expect(getOperators(formatMessage, 'enumeration').map((o) => o.value)).toEqual([
        '$eq',
        '$ne',
        '$null',
        '$notNull',
      ]);
      expect(getOperators(formatMessage, 'boolean').map((o) => o.value)).toEqual([
        '$eq',
        '$ne',
        '$null',
        '$notNull',
        '$eqi',
        '$nei',
      ]);
    });
  });

  describe('getReadableFields', () => {
    it('reads the field list from the Content Manager read permission of the type', () => {
      const permissions = [
        {
          action: 'plugin::content-manager.explorer.read',
          subject: 'api::page.page',
          properties: { fields: ['title'] },
        },
        {
          action: 'plugin::content-manager.explorer.read',
          subject: 'api::article.article',
          properties: { fields: ['slug'] },
        },
      ];
      expect(getReadableFields(permissions, 'api::page.page')).toEqual(['title']);
      expect(getReadableFields(permissions, 'api::missing.missing')).toEqual([]);
    });
  });

  describe('buildFilterOptions', () => {
    const schema = {
      uid: 'api::article.article',
      kind: 'collectionType',
      info: { displayName: 'Article' },
      options: { draftAndPublish: true },
      attributes: {
        id: { type: 'integer' },
        documentId: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'richtext' },
        category: { type: 'enumeration', enum: ['news', 'guide'] },
        cover: { type: 'media' },
        author: { type: 'relation', relation: 'manyToOne', target: 'api::author.author' },
        createdAt: { type: 'datetime' },
        updatedAt: { type: 'datetime' },
        createdBy: { type: 'relation', relation: 'oneToOne', target: 'admin::user' },
      },
    };
    const layout = {
      layout: [],
      metadatas: {
        title: { label: 'Title' },
        category: { label: 'Category' },
        author: { label: 'Author', mainField: 'name' },
      },
      options: {},
      settings: {},
    } as any;

    it('includes id, documentId, readable filterable fields, timestamps and the status filter', () => {
      const options = buildFilterOptions({
        schema,
        layout,
        readableFields: ['title', 'body', 'category', 'cover', 'author'],
        canReadAdminUsers: true,
        formatMessage,
      });
      const names = options.map((o) => o.name);
      expect(names).toEqual(
        expect.arrayContaining([
          'id',
          'documentId',
          'title',
          'category',
          'author',
          'createdAt',
          'updatedAt',
          '__status',
        ])
      );
      expect(names).not.toContain('body');
      expect(names).not.toContain('cover');
      expect(names).not.toContain('createdBy');
    });

    it('excludes fields the user cannot read', () => {
      const options = buildFilterOptions({
        schema,
        layout,
        readableFields: ['title'],
        canReadAdminUsers: false,
        formatMessage,
      });
      expect(options.map((o) => o.name)).not.toContain('category');
    });

    it('sets enumeration options and relation main fields', () => {
      const options = buildFilterOptions({
        schema,
        layout,
        readableFields: ['category', 'author'],
        canReadAdminUsers: false,
        formatMessage,
      });
      const category = options.find((o) => o.name === 'category');
      expect(category?.options).toEqual([
        { label: 'news', value: 'news' },
        { label: 'guide', value: 'guide' },
      ]);
      const author = options.find((o) => o.name === 'author');
      expect(author?.mainField).toEqual({ name: 'name', type: 'string' });
    });

    it('sorts options by label', () => {
      const options = buildFilterOptions({
        schema,
        layout,
        readableFields: ['title', 'category'],
        canReadAdminUsers: false,
        formatMessage,
      });
      const labels = options.map((o) => o.label);
      expect(labels).toEqual(
        [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
      );
    });
  });
});
