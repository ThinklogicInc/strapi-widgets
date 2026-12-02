import { vi } from 'vitest';
/**
 * A small in-memory stand-in for the parts of `strapi` the plugin services use:
 * `db.query(uid)` for the plugin's own tables and for entry existence checks,
 * `db.transaction`, `db.connection` (folder counts), `store`, `config`, `contentTypes`,
 * `plugin(...).service(...)`, `documents(uid).count` and `log`.
 */
import { FOLDER_ITEM_UID, FOLDER_UID, PLUGIN_ID } from '../../server/src/constants';
import foldersService from '../../server/src/services/folders';
import itemsService from '../../server/src/services/items';
import settingsService from '../../server/src/services/settings';

type Row = Record<string, any>;

const matchesCondition = (value: any, condition: any): boolean => {
  if (condition !== null && typeof condition === 'object' && !Array.isArray(condition)) {
    if ('$null' in condition) {
      return condition.$null
        ? value === null || value === undefined
        : value !== null && value !== undefined;
    }
    if ('$in' in condition) {
      return condition.$in.includes(value);
    }
    if ('$notIn' in condition) {
      return !condition.$notIn.includes(value);
    }
    if ('$startsWith' in condition) {
      return typeof value === 'string' && value.startsWith(condition.$startsWith);
    }
    if ('id' in condition) {
      // relation shorthand: { parent: { id: X } } against { parent: { id } }
      return matchesCondition(value?.id ?? null, condition.id);
    }
    return Object.entries(condition).every(([key, nested]) =>
      matchesCondition(value?.[key], nested)
    );
  }
  return value === condition;
};

const matchesWhere = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([field, condition]) => matchesCondition(row[field], condition));

const applyOrder = (
  rows: Row[],
  orderBy?: Array<Record<string, 'asc' | 'desc'>> | Record<string, 'asc' | 'desc'>
) => {
  if (!orderBy) {
    return rows;
  }
  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...rows].sort((a, b) => {
    for (const clause of clauses) {
      const [field, direction] = Object.entries(clause)[0];
      const av = a[field];
      const bv = b[field];
      if (av === bv) continue;
      const result = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
      return direction === 'desc' ? -result : result;
    }
    return 0;
  });
};

const RELATION_FIELDS: Record<string, string[]> = {
  [FOLDER_UID]: ['parent'],
  [FOLDER_ITEM_UID]: ['folder'],
};

const normalizeData = (uid: string, data: Row): Row => {
  const out: Row = { ...data };
  for (const field of RELATION_FIELDS[uid] ?? []) {
    if (field in out) {
      const value = out[field];
      out[field] =
        value === null || value === undefined
          ? null
          : typeof value === 'object'
            ? { id: value.id }
            : { id: value };
    }
  }
  return out;
};

export class FakeDb {
  tables = new Map<string, Row[]>();
  nextId = 1;

  rows(uid: string): Row[] {
    if (!this.tables.has(uid)) {
      this.tables.set(uid, []);
    }
    return this.tables.get(uid)!;
  }

  query(uid: string) {
    const table = () => this.rows(uid);
    return {
      findMany: async ({ where, orderBy, limit }: Row = {}) => {
        const rows = applyOrder(
          table().filter((row) => matchesWhere(row, where)),
          orderBy
        );
        return (limit ? rows.slice(0, limit) : rows).map((row) => ({ ...row }));
      },
      findOne: async ({ where }: Row = {}) => {
        const row = table().find((candidate) => matchesWhere(candidate, where));
        return row ? { ...row } : null;
      },
      count: async ({ where }: Row = {}) =>
        table().filter((row) => matchesWhere(row, where)).length,
      create: async ({ data }: Row) => {
        const row = { id: this.nextId++, order: 0, ...normalizeData(uid, data) };
        table().push(row);
        return { ...row };
      },
      update: async ({ where, data }: Row) => {
        const row = table().find((candidate) => matchesWhere(candidate, where));
        if (!row) return null;
        Object.assign(row, normalizeData(uid, data));
        return { ...row };
      },
      delete: async ({ where }: Row) => {
        const index = table().findIndex((candidate) => matchesWhere(candidate, where));
        if (index === -1) return null;
        const [removed] = table().splice(index, 1);
        return removed;
      },
      deleteMany: async ({ where }: Row) => {
        const before = table().length;
        this.tables.set(
          uid,
          table().filter((row) => !matchesWhere(row, where))
        );
        return { count: before - this.rows(uid).length };
      },
    };
  }
}

export interface FakeStrapiOptions {
  contentTypes?: Record<string, Row>;
  config?: { contentTypes?: string[]; maxDepth?: number };
}

const defaultContentTypes = {
  'api::page.page': {
    uid: 'api::page.page',
    kind: 'collectionType',
    info: { displayName: 'Page' },
    options: {},
  },
  'api::article.article': {
    uid: 'api::article.article',
    kind: 'collectionType',
    info: { displayName: 'Article' },
    options: { draftAndPublish: true },
    pluginOptions: { i18n: { localized: true } },
  },
  'api::hidden.hidden': {
    uid: 'api::hidden.hidden',
    kind: 'collectionType',
    info: { displayName: 'Hidden' },
    pluginOptions: { 'content-manager': { visible: false } },
  },
  'api::single.single': {
    uid: 'api::single.single',
    kind: 'singleType',
    info: { displayName: 'Single' },
  },
  [FOLDER_UID]: { uid: FOLDER_UID, kind: 'collectionType', info: { displayName: 'Folder' } },
};

export const createFakeStrapi = (options: FakeStrapiOptions = {}) => {
  const db = new FakeDb();
  const store = new Map<string, unknown>();
  const config = { contentTypes: [] as string[], maxDepth: 3, ...(options.config ?? {}) };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const strapi: any = {
    contentTypes: options.contentTypes ?? defaultContentTypes,
    log,
    config: {
      get: (key: string, fallback?: unknown) =>
        key === `plugin::${PLUGIN_ID}` ? config : fallback,
    },
    store: () => ({
      get: async ({ key }: { key: string }) => store.get(key) ?? null,
      set: async ({ key, value }: { key: string; value: unknown }) => {
        store.set(key, value);
      },
    }),
    db: {
      query: (uid: string) => db.query(uid),
      // Strapi passes { trx, ... }; the fake is SQLite, so the tree lock (adapters/tree-db-lock.ts)
      // never touches trx here.
      transaction: async (fn: (params: { trx: unknown }) => Promise<unknown>) => fn({ trx: null }),
      dialect: { client: 'sqlite' },
      metadata: { get: () => ({ tableName: 'content_tree_folder_items' }) },
      connection: () => {
        // knex-like chain used by countByFolder; resolves from the in-memory folder items
        const state: { contentTypes?: string[] } = {};
        const chain: any = {
          select: () => chain,
          count: () => chain,
          whereIn: (_column: string, values: string[]) => {
            state.contentTypes = values;
            return chain;
          },
          whereNotNull: () => chain,
          groupBy: () => {
            const counts = new Map<number, number>();
            for (const row of db.rows(FOLDER_ITEM_UID)) {
              if (!row.folder?.id) continue;
              if (state.contentTypes && !state.contentTypes.includes(row.contentType)) continue;
              counts.set(row.folder.id, (counts.get(row.folder.id) ?? 0) + 1);
            }
            return Promise.resolve(
              Array.from(counts.entries()).map(([folderId, count]) => ({
                folder_id: folderId,
                count,
              }))
            );
          },
        };
        return chain;
      },
    },
    documents: (uid: string) => ({
      count: async (params: Row = {}) =>
        db.rows(uid).filter((row) => matchesWhere(row, params.filters)).length,
    }),
  };

  const services: Record<string, any> = {};
  services.settings = settingsService({ strapi });
  services.folders = foldersService({ strapi });
  services.items = itemsService({ strapi });
  strapi.plugin = (name: string) => {
    if (name !== PLUGIN_ID) {
      throw new Error(`unexpected plugin ${name}`);
    }
    return { service: (serviceName: string) => services[serviceName] };
  };

  /** Adds a fake content entry so existence checks pass. */
  const addEntry = (uid: string, documentId: string, extra: Row = {}) => {
    db.rows(uid).push({ id: db.nextId++, documentId, ...extra });
  };

  return { strapi, db, store, services, addEntry, log };
};

export type FakeStrapi = ReturnType<typeof createFakeStrapi>;
