import { describe, expect, it } from 'vitest';
import { createFakeStrapi } from '../../../tests/helpers/fake-strapi';

describe('settings service', () => {
  it('lists only collection types visible in the Content Manager, excluding its own', () => {
    const { services } = createFakeStrapi();
    const uids = services.settings.getAvailableContentTypes().map((type: any) => type.uid);
    expect(uids).toEqual(['api::article.article', 'api::page.page']);
  });

  it('seeds the store from configuration once and never overwrites it', async () => {
    const { services, store, log } = createFakeStrapi({
      config: { contentTypes: ['api::page.page', 'api::missing.missing'], maxDepth: 2 },
    });

    const seeded = await services.settings.seedFromConfig();
    expect(seeded).toEqual({ contentTypes: ['api::page.page'], maxDepth: 2 });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('api::missing.missing'));

    store.set('settings', { contentTypes: ['api::article.article'], maxDepth: 5 });
    const again = await services.settings.seedFromConfig();
    expect(again).toEqual({ contentTypes: ['api::article.article'], maxDepth: 5 });
  });

  it('validates content types and depth on update', async () => {
    const { services } = createFakeStrapi();
    await expect(
      services.settings.set({ contentTypes: ['api::nope.nope'], maxDepth: 3 })
    ).rejects.toThrow('Unknown or unsupported content types');
    await expect(
      services.settings.set({ contentTypes: ['api::page.page'], maxDepth: 0 })
    ).rejects.toThrow('maxDepth');
    await expect(
      services.settings.set({ contentTypes: ['api::page.page'], maxDepth: 21 })
    ).rejects.toThrow('between 1 and 20');
    await expect(
      services.settings.set({ contentTypes: ['api::single.single'], maxDepth: 3 })
    ).rejects.toThrow('Unknown or unsupported');

    const saved = await services.settings.set({
      contentTypes: ['api::page.page', 'api::page.page'],
      maxDepth: 4,
    });
    expect(saved).toEqual({ contentTypes: ['api::page.page'], maxDepth: 4 });
    expect(await services.settings.getMaxDepth()).toBe(4);
  });

  it('drops enabled types that no longer exist in the project', async () => {
    const { services, store } = createFakeStrapi();
    store.set('settings', {
      contentTypes: ['api::page.page', 'api::deleted.deleted'],
      maxDepth: 3,
    });
    const enabled = await services.settings.getEnabledContentTypes();
    expect(enabled.map((type: any) => type.uid)).toEqual(['api::page.page']);
    expect(await services.settings.isEnabled('api::deleted.deleted')).toBe(false);
  });

  it('refuses a depth limit below the deepest existing folder', async () => {
    const { services } = createFakeStrapi({ config: { contentTypes: [], maxDepth: 3 } });
    await services.settings.seedFromConfig();
    const a = await services.folders.create({ name: 'A', parentId: null });
    const b = await services.folders.create({ name: 'B', parentId: a.id });
    await services.folders.create({ name: 'C', parentId: b.id });

    expect(await services.folders.getDeepestLevel()).toBe(3);
    await expect(services.settings.set({ contentTypes: [], maxDepth: 2 })).rejects.toThrow(
      'Some folders are 3 levels deep'
    );
    expect(await services.settings.getMaxDepth()).toBe(3);

    // Equal to the deepest folder, or higher, is fine.
    await expect(services.settings.set({ contentTypes: [], maxDepth: 3 })).resolves.toEqual({
      contentTypes: [],
      maxDepth: 3,
    });
    await expect(services.settings.set({ contentTypes: [], maxDepth: 5 })).resolves.toBeDefined();
  });

  it('reports no folders as depth 0, so any limit is accepted', async () => {
    const { services } = createFakeStrapi();
    expect(await services.folders.getDeepestLevel()).toBe(0);
    await expect(services.settings.set({ contentTypes: [], maxDepth: 1 })).resolves.toBeDefined();
  });
});
