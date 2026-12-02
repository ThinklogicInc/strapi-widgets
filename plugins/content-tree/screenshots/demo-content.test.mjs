import { describe, expect, it } from 'vitest';

import { EDITORS, ENTRIES, editorEmail, entryData, FOLDERS, SIGNED_IN } from './demo-content.mjs';

describe('screenshot demo content', () => {
  it('uses only reserved example.com addresses', () => {
    for (const editor of EDITORS) {
      expect(editorEmail(editor)).toMatch(/^[a-z]+\.[a-z]+@example\.com$/);
    }
  });

  it('keeps folders within the default depth of 3, each parent declared first', () => {
    const depth = new Map();
    for (const folder of FOLDERS) {
      if (folder.parent) {
        expect(depth.has(folder.parent)).toBe(true);
      }
      depth.set(folder.name, folder.parent ? depth.get(folder.parent) + 1 : 1);
    }
    expect(Math.max(...depth.values())).toBeLessThanOrEqual(3);
    expect(new Set(FOLDERS.map((f) => f.name)).size).toBe(FOLDERS.length);
  });

  it('places entries only in declared folders, by declared editors, with valid fields', () => {
    const folders = new Set(FOLDERS.map((f) => f.name));
    const editors = new Set(EDITORS.map((e) => e.key));
    for (const entry of ENTRIES) {
      if (entry.folder) expect(folders.has(entry.folder)).toBe(true);
      if (entry.by) expect(editors.has(entry.by)).toBe(true);
      if (entry.type === 'article') {
        expect(['news', 'guide', 'release']).toContain(entry.category);
        expect(['draft', 'published', 'modified']).toContain(entry.state);
      } else {
        expect(entry.type).toBe('page');
        expect(entry.path).toMatch(/^\/[a-z0-9/-]+$/);
      }
    }
    const paths = ENTRIES.filter((e) => e.type === 'page').map((e) => e.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('leaves a few entries in the root for the move screenshot', () => {
    expect(ENTRIES.filter((e) => !e.folder).length).toBeGreaterThanOrEqual(2);
  });

  it('builds Content Manager bodies with a slug for articles', () => {
    expect(
      entryData({ type: 'article', title: 'Spring release: faster search', category: 'release' })
    ).toMatchObject({ slug: 'spring-release-faster-search', category: 'release' });
    expect(entryData({ type: 'page', title: 'Pricing', path: '/pricing' })).toMatchObject({
      title: 'Pricing',
      path: '/pricing',
    });
  });

  it('signs in as a made-up admin too', () => {
    expect(SIGNED_IN).toEqual({ firstname: 'Alex', lastname: 'Morgan' });
  });
});
