import { describe, expect, it } from 'vitest';
import type { FolderNode } from '../types';
import { getDropBlock, reorderByDrop } from './dnd';

const folder = (
  id: number,
  parentId: number | null,
  depth: number,
  children: FolderNode[] = []
): FolderNode => ({
  id,
  name: `F${id}`,
  path: '',
  order: 0,
  parentId,
  depth,
  itemCount: 0,
  children,
});

// Projects(1) > Alpha(2) > Docs(3); Projects > Beta(4); Archive(5)
const tree = [
  folder(1, null, 1, [folder(2, 1, 2, [folder(3, 2, 3)]), folder(4, 1, 2)]),
  folder(5, null, 1),
];

const entries = (fromFolderId: number | null) => ({
  kind: 'entries' as const,
  entries: [{ contentType: 'api::page.page', documentId: 'p1' }],
  fromFolderId,
  rowIds: ['api::page.page:p1'],
});

describe('drag and drop rules', () => {
  it('lets entries drop anywhere except the folder they are in', () => {
    expect(getDropBlock(entries(2), 2, tree, 3)).toBe('current');
    expect(getDropBlock(entries(2), null, tree, 3)).toBeNull();
    expect(getDropBlock(entries(null), null, tree, 3)).toBe('current');
    expect(getDropBlock(entries(null), 3, tree, 3)).toBeNull();
  });

  it('applies the Move folder rules to dragged folders', () => {
    const alpha = { kind: 'folder' as const, folderId: 2 };
    expect(getDropBlock(alpha, 5, tree, 3)).toBeNull();
    expect(getDropBlock(alpha, null, tree, 3)).toBeNull();
    expect(getDropBlock(alpha, 1, tree, 3)).toBe('current');
    expect(getDropBlock(alpha, 2, tree, 3)).toBe('self');
    expect(getDropBlock(alpha, 3, tree, 3)).toBe('descendant');
    expect(getDropBlock(alpha, 4, tree, 3)).toBe('depth');
    expect(getDropBlock({ kind: 'folder', folderId: 99 }, null, tree, 3)).toBe('missing');
  });

  it('reorders rows around the drop target', () => {
    const order = ['a', 'b', 'c', 'd'];
    expect(reorderByDrop(order, ['a'], 'c', 'after')).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderByDrop(order, ['d'], 'a', 'before')).toEqual(['d', 'a', 'b', 'c']);
    // Several rows keep their relative order.
    expect(reorderByDrop(order, ['d', 'a'], 'c', 'before')).toEqual(['b', 'a', 'd', 'c']);
  });

  it('returns null when nothing changes or the target is being dragged', () => {
    const order = ['a', 'b', 'c'];
    expect(reorderByDrop(order, ['a'], 'b', 'before')).toBeNull();
    expect(reorderByDrop(order, ['b'], 'a', 'after')).toBeNull();
    expect(reorderByDrop(order, ['a', 'b'], 'b', 'after')).toBeNull();
    expect(reorderByDrop(order, ['x'], 'a', 'before')).toBeNull();
  });
});
