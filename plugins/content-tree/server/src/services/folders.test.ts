import { describe, expect, it } from 'vitest';
import { createFakeStrapi, type FakeStrapi } from '../../../tests/helpers/fake-strapi';
import { FOLDER_ITEM_UID, FOLDER_UID } from '../constants';

const setup = (maxDepth = 3) => {
  const fake = createFakeStrapi({ config: { contentTypes: ['api::page.page'], maxDepth } });
  return fake;
};

const paths = (fake: FakeStrapi) =>
  Object.fromEntries(fake.db.rows(FOLDER_UID).map((row) => [row.name, row.path]));

describe('folders service', () => {
  describe('create', () => {
    it('creates top-level and nested folders with materialized paths and sequential order', async () => {
      const { services } = setup();
      const a = await services.folders.create({ name: ' Projects ', parentId: null });
      const b = await services.folders.create({ name: 'Archive', parentId: null });
      const child = await services.folders.create({ name: 'Alpha', parentId: a.id });

      expect(a).toMatchObject({ name: 'Projects', path: `/${a.id}`, order: 0 });
      expect(b.order).toBe(1);
      expect(child).toMatchObject({ path: `/${a.id}/${child.id}`, parent: { id: a.id } });
    });

    it('rejects a fourth level when maxDepth is 3', async () => {
      const { services } = setup(3);
      const l1 = await services.folders.create({ name: 'L1', parentId: null });
      const l2 = await services.folders.create({ name: 'L2', parentId: l1.id });
      const l3 = await services.folders.create({ name: 'L3', parentId: l2.id });
      await expect(services.folders.create({ name: 'L4', parentId: l3.id })).rejects.toThrow(
        'nested deeper than 3'
      );
    });

    it('nests up to the configured ceiling of 20 levels and rejects the next one', async () => {
      const { services } = setup(20);
      let parentId: number | null = null;
      let deepest: { id: number; path: string } | null = null;
      for (let level = 1; level <= 20; level += 1) {
        deepest = await services.folders.create({ name: `L${level}`, parentId });
        parentId = deepest!.id;
      }
      expect(deepest!.path.split('/').filter(Boolean)).toHaveLength(20);
      await expect(services.folders.create({ name: 'L21', parentId })).rejects.toThrow(
        'nested deeper than 20'
      );
    });

    it('rejects duplicate sibling names case-insensitively but allows them elsewhere', async () => {
      const { services } = setup();
      const parent = await services.folders.create({ name: 'Docs', parentId: null });
      await expect(services.folders.create({ name: 'docs', parentId: null })).rejects.toThrow(
        'already exists'
      );
      await expect(
        services.folders.create({ name: 'Docs', parentId: parent.id })
      ).resolves.toMatchObject({ name: 'Docs' });
    });

    it('rejects a missing parent', async () => {
      const { services } = setup();
      await expect(services.folders.create({ name: 'X', parentId: 999 })).rejects.toThrow(
        'Folder not found'
      );
    });
  });

  describe('update', () => {
    it('renames and checks sibling uniqueness', async () => {
      const { services } = setup();
      const a = await services.folders.create({ name: 'A', parentId: null });
      await services.folders.create({ name: 'B', parentId: null });
      await expect(services.folders.update(a.id, { name: 'b' })).rejects.toThrow('already exists');
      const renamed = await services.folders.update(a.id, { name: 'C' });
      expect(renamed.name).toBe('C');
    });

    it('moves a folder and rewrites the paths of its subtree', async () => {
      const fake = setup(4);
      const { services } = fake;
      const a = await services.folders.create({ name: 'A', parentId: null });
      const b = await services.folders.create({ name: 'B', parentId: null });
      const a1 = await services.folders.create({ name: 'A1', parentId: a.id });
      const a11 = await services.folders.create({ name: 'A11', parentId: a1.id });

      await services.folders.update(a1.id, { parentId: b.id });

      expect(paths(fake)).toEqual({
        A: `/${a.id}`,
        B: `/${b.id}`,
        A1: `/${b.id}/${a1.id}`,
        A11: `/${b.id}/${a1.id}/${a11.id}`,
      });
    });

    it('refuses to move a folder into itself or into a descendant', async () => {
      const { services } = setup();
      const a = await services.folders.create({ name: 'A', parentId: null });
      const a1 = await services.folders.create({ name: 'A1', parentId: a.id });
      await expect(services.folders.update(a.id, { parentId: a.id })).rejects.toThrow(
        'into itself'
      );
      await expect(services.folders.update(a.id, { parentId: a1.id })).rejects.toThrow(
        'subfolders'
      );
    });

    it('refuses a move that would exceed the maximum depth', async () => {
      const { services } = setup(3);
      const a = await services.folders.create({ name: 'A', parentId: null });
      const a1 = await services.folders.create({ name: 'A1', parentId: a.id });
      const b = await services.folders.create({ name: 'B', parentId: null });
      const b1 = await services.folders.create({ name: 'B1', parentId: b.id });
      // moving A (height 2) under B1 (depth 2) would create depth 4
      await expect(services.folders.update(a.id, { parentId: b1.id })).rejects.toThrow(
        'nested deeper'
      );
      // moving A1 (height 1) under B1 is depth 3: fine
      await expect(services.folders.update(a1.id, { parentId: b1.id })).resolves.toBeTruthy();
    });

    it('reorders siblings and renumbers them', async () => {
      const fake = setup();
      const { services } = fake;
      const a = await services.folders.create({ name: 'A', parentId: null });
      const b = await services.folders.create({ name: 'B', parentId: null });
      const c = await services.folders.create({ name: 'C', parentId: null });

      await services.folders.update(c.id, { order: 0 });
      const tree = await services.folders.getTree();
      expect(tree.map((node: { name: string }) => node.name)).toEqual(['C', 'A', 'B']);
      expect(tree.map((node: { order: number }) => node.order)).toEqual([0, 1, 2]);
      expect([a.id, b.id, c.id]).toHaveLength(3);
    });
  });

  describe('delete', () => {
    it('reparents subfolders and entries to the parent and renumbers siblings', async () => {
      const fake = setup(4);
      const { services, db } = fake;
      const root = await services.folders.create({ name: 'Root', parentId: null });
      const mid = await services.folders.create({ name: 'Mid', parentId: root.id });
      const leaf = await services.folders.create({ name: 'Leaf', parentId: mid.id });
      const leaf2 = await services.folders.create({ name: 'Leaf2', parentId: leaf.id });
      await db.query(FOLDER_ITEM_UID).create({
        data: { folder: mid.id, contentType: 'api::page.page', entryDocumentId: 'p1', order: 0 },
      });

      await services.folders.delete(mid.id);

      expect(paths(fake)).toEqual({
        Root: `/${root.id}`,
        Leaf: `/${root.id}/${leaf.id}`,
        Leaf2: `/${root.id}/${leaf.id}/${leaf2.id}`,
      });
      const items = await db.query(FOLDER_ITEM_UID).findMany({});
      expect(items).toHaveLength(1);
      expect(items[0].folder).toEqual({ id: root.id });
    });

    it('deleting a top-level folder moves entries to the root by removing their placements', async () => {
      const { services, db } = setup();
      const top = await services.folders.create({ name: 'Top', parentId: null });
      await db.query(FOLDER_ITEM_UID).create({
        data: { folder: top.id, contentType: 'api::page.page', entryDocumentId: 'p1', order: 0 },
      });

      await services.folders.delete(top.id);

      expect(await db.query(FOLDER_UID).findMany({})).toHaveLength(0);
      expect(await db.query(FOLDER_ITEM_UID).findMany({})).toHaveLength(0);
    });
  });

  describe('getTree and ancestors', () => {
    it('returns a nested tree with entry counts limited to enabled types', async () => {
      const { services, db, store } = setup();
      store.set('settings', { contentTypes: ['api::page.page'], maxDepth: 3 });
      const a = await services.folders.create({ name: 'A', parentId: null });
      const a1 = await services.folders.create({ name: 'A1', parentId: a.id });
      await db.query(FOLDER_ITEM_UID).create({
        data: { folder: a1.id, contentType: 'api::page.page', entryDocumentId: 'p1', order: 0 },
      });
      await db.query(FOLDER_ITEM_UID).create({
        data: {
          folder: a1.id,
          contentType: 'api::article.article',
          entryDocumentId: 'x1',
          order: 1,
        },
      });

      const tree = await services.folders.getTree();
      expect(tree).toHaveLength(1);
      expect(tree[0].children[0]).toMatchObject({ name: 'A1', depth: 2, itemCount: 1 });

      const ancestors = await services.folders.getAncestors(await services.folders.findOne(a1.id));
      expect(ancestors.map((f: any) => f.name)).toEqual(['A']);
    });
  });

  describe('concurrency and limits', () => {
    it('serializes concurrent creates so sibling names stay unique', async () => {
      const { services } = setup();
      const results = await Promise.allSettled([
        services.folders.create({ name: 'Blog', parentId: null }),
        services.folders.create({ name: 'blog', parentId: null }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    });

    it('renames a subfolder that would clash with a name at the level it moves up to', async () => {
      const fake = setup();
      const parent = await fake.services.folders.create({ name: 'Parent', parentId: null });
      await fake.services.folders.create({ name: 'Drafts', parentId: parent.id });
      const middle = await fake.services.folders.create({ name: 'Middle', parentId: parent.id });
      await fake.services.folders.create({ name: 'Drafts', parentId: middle.id });

      await fake.services.folders.delete(middle.id);

      const names = fake.db
        .rows(FOLDER_UID)
        .filter((row) => row.parent?.id === parent.id || row.parent === parent.id)
        .map((row) => row.name)
        .sort();
      expect(names).toEqual(['Drafts', 'Drafts (2)']);
    });
  });
});
