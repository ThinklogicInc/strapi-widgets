import { describe, expect, it } from 'vitest';
import { createFakeStrapi } from '../../../tests/helpers/fake-strapi';
import { FOLDER_ITEM_UID } from '../constants';

const PAGE = 'api::page.page';
const ARTICLE = 'api::article.article';

const setup = async () => {
  const fake = createFakeStrapi({ config: { contentTypes: [PAGE, ARTICLE], maxDepth: 3 } });
  await fake.services.settings.seedFromConfig();
  const folderA = await fake.services.folders.create({ name: 'A', parentId: null });
  const folderB = await fake.services.folders.create({ name: 'B', parentId: null });
  for (const id of ['p1', 'p2', 'p3']) fake.addEntry(PAGE, id);
  fake.addEntry(ARTICLE, 'a1');
  fake.addEntry('api::hidden.hidden', 'h1');
  return { ...fake, folderA, folderB };
};

const placements = async (fake: Awaited<ReturnType<typeof setup>>) =>
  (await fake.db.query(FOLDER_ITEM_UID).findMany({ orderBy: [{ order: 'asc' }] })).map((row) => ({
    doc: row.entryDocumentId,
    folder: row.folder?.id ?? null,
    order: row.order,
  }));

describe('items service', () => {
  describe('move', () => {
    it('places entries in a folder, appending after existing ones', async () => {
      const fake = await setup();
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderA.id);
      await fake.services.items.move(
        [
          { contentType: PAGE, documentId: 'p2' },
          { contentType: ARTICLE, documentId: 'a1' },
        ],
        fake.folderA.id
      );

      expect(await placements(fake)).toEqual([
        { doc: 'p1', folder: fake.folderA.id, order: 0 },
        { doc: 'p2', folder: fake.folderA.id, order: 1 },
        { doc: 'a1', folder: fake.folderA.id, order: 2 },
      ]);
    });

    it('moves an already placed entry to another folder and to the root', async () => {
      const fake = await setup();
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderA.id);
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderB.id);
      expect(await placements(fake)).toEqual([{ doc: 'p1', folder: fake.folderB.id, order: 0 }]);

      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], null);
      expect(await placements(fake)).toEqual([]);
    });

    it('is a no-op for an entry already in the target folder', async () => {
      const fake = await setup();
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderA.id);
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderA.id);
      expect(await placements(fake)).toEqual([{ doc: 'p1', folder: fake.folderA.id, order: 0 }]);
    });

    it('rejects disabled content types, unknown entries and unknown folders', async () => {
      const fake = await setup();
      await expect(
        fake.services.items.move(
          [{ contentType: 'api::hidden.hidden', documentId: 'h1' }],
          fake.folderA.id
        )
      ).rejects.toThrow('not enabled');
      await expect(
        fake.services.items.move([{ contentType: PAGE, documentId: 'ghost' }], fake.folderA.id)
      ).rejects.toThrow('was not found');
      await expect(
        fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], 999)
      ).rejects.toThrow('Folder not found');
      expect(await placements(fake)).toEqual([]);
    });
  });

  describe('listing helpers', () => {
    it('lists ordered document ids per folder and type, and all placed ids per type', async () => {
      const fake = await setup();
      await fake.services.items.move(
        [
          { contentType: PAGE, documentId: 'p2' },
          { contentType: PAGE, documentId: 'p1' },
          { contentType: ARTICLE, documentId: 'a1' },
        ],
        fake.folderA.id
      );
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p3' }], fake.folderB.id);

      expect(await fake.services.items.listOrderedDocumentIds(fake.folderA.id, PAGE)).toEqual([
        'p2',
        'p1',
      ]);
      expect((await fake.services.items.listPlacedDocumentIds(PAGE)).sort()).toEqual([
        'p1',
        'p2',
        'p3',
      ]);
      expect(await fake.services.items.countInFolder(fake.folderA.id, PAGE)).toBe(2);

      const counts = await fake.services.items.countByFolder([PAGE]);
      expect(counts.get(fake.folderA.id)).toBe(2);
      expect(counts.get(fake.folderB.id)).toBe(1);
      expect((await fake.services.items.countByFolder([])).size).toBe(0);
    });

    it('looks up the placement of an entry with its ancestors', async () => {
      const fake = await setup();
      const child = await fake.services.folders.create({
        name: 'Child',
        parentId: fake.folderA.id,
      });
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], child.id);

      const placement = await fake.services.items.lookup({ contentType: PAGE, documentId: 'p1' });
      expect(placement?.folder.id).toBe(child.id);
      expect(placement?.ancestors.map((f: any) => f.name)).toEqual(['A']);
      expect(await fake.services.items.lookup({ contentType: PAGE, documentId: 'p2' })).toBeNull();
    });
  });

  describe('reorder', () => {
    it('permutes only the listed entries within the positions they occupy', async () => {
      const fake = await setup();
      await fake.services.items.move(
        [
          { contentType: PAGE, documentId: 'p1' },
          { contentType: PAGE, documentId: 'p2' },
          { contentType: PAGE, documentId: 'p3' },
          { contentType: ARTICLE, documentId: 'a1' },
        ],
        fake.folderA.id
      );

      // swap p3 and p1 while leaving p2 (position 1) and a1 (position 3) untouched
      await fake.services.items.reorder(fake.folderA.id, [
        { contentType: PAGE, documentId: 'p3' },
        { contentType: PAGE, documentId: 'p1' },
      ]);

      expect((await placements(fake)).map((p) => p.doc)).toEqual(['p3', 'p2', 'p1', 'a1']);
    });

    it('rejects entries that are not in the folder', async () => {
      const fake = await setup();
      await expect(
        fake.services.items.reorder(fake.folderA.id, [{ contentType: PAGE, documentId: 'p1' }])
      ).rejects.toThrow('is not in folder');
    });
  });

  describe('cleanup', () => {
    it('removes the placement of a deleted entry', async () => {
      const fake = await setup();
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderA.id);
      expect(
        await fake.services.items.removeForEntry({ contentType: PAGE, documentId: 'p1' })
      ).toBe(1);
      expect(
        await fake.services.items.removeForEntry({ contentType: PAGE, documentId: 'p1' })
      ).toBe(0);
      expect(await placements(fake)).toEqual([]);
    });

    it('reports and purges orphaned placements', async () => {
      const fake = await setup();
      await fake.db.query(FOLDER_ITEM_UID).create({
        data: {
          folder: fake.folderA.id,
          contentType: 'api::gone.gone',
          entryDocumentId: 'g1',
          order: 0,
        },
      });
      await fake.db.query(FOLDER_ITEM_UID).create({
        data: { folder: fake.folderA.id, contentType: PAGE, entryDocumentId: 'missing', order: 1 },
      });
      await fake.services.items.move([{ contentType: PAGE, documentId: 'p1' }], fake.folderA.id);

      const report = await fake.services.items.findOrphans();
      expect(report.missingContentType.map((r: any) => r.entryDocumentId)).toEqual(['g1']);
      expect(report.missingEntry.map((r: any) => r.entryDocumentId)).toEqual(['missing']);

      expect(await fake.services.items.purgeOrphans()).toEqual({ removed: 2 });
      expect((await placements(fake)).map((p) => p.doc)).toEqual(['p1']);
    });
  });

  describe('countByContentType', () => {
    it('counts placements per type and keeps those of disabled types', async () => {
      const fake = await setup();
      await fake.services.items.move(
        [
          { contentType: PAGE, documentId: 'p1' },
          { contentType: PAGE, documentId: 'p2' },
          { contentType: ARTICLE, documentId: 'a1' },
        ],
        fake.folderA.id
      );
      expect(await fake.services.items.countByContentType()).toEqual({ [PAGE]: 2, [ARTICLE]: 1 });

      // Disabling a type does not remove its placements.
      await fake.services.settings.set({ contentTypes: [PAGE], maxDepth: 3 });
      expect(await fake.services.items.countByContentType()).toEqual({ [PAGE]: 2, [ARTICLE]: 1 });
    });
  });
});
