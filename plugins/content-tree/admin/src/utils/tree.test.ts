import { describe, expect, it } from 'vitest';
import type { FolderNode } from '../types';
import {
  abbreviateNames,
  collapseBreadcrumb,
  findNode,
  getAncestorIds,
  getBreadcrumb,
  getFolderMoveBlock,
  listVisibleRows,
  subtreeHeight,
} from './tree';

const node = (
  id: number,
  name: string,
  children: FolderNode[] = [],
  itemCount = 0
): FolderNode => ({
  id,
  name,
  path: `/${id}`,
  order: 0,
  parentId: null,
  depth: 1,
  itemCount,
  children,
});

const tree: FolderNode[] = [
  node(1, 'Projects', [node(2, 'Alpha', [node(3, 'Docs', [], 2)], 1), node(4, 'Beta')], 3),
  node(5, 'Archive'),
];

describe('admin tree utils', () => {
  it('finds nodes at any depth and returns undefined for the root', () => {
    expect(findNode(tree, 3)?.name).toBe('Docs');
    expect(findNode(tree, null)).toBeUndefined();
    expect(findNode(tree, 99)).toBeUndefined();
  });

  it('builds a breadcrumb from the outermost ancestor to the folder', () => {
    expect(getBreadcrumb(tree, 3).map((n) => n.name)).toEqual(['Projects', 'Alpha', 'Docs']);
    expect(getBreadcrumb(tree, null)).toEqual([]);
    expect(getBreadcrumb(tree, 99)).toEqual([]);
  });

  it('lists ancestor ids so the tree can expand down to a folder', () => {
    expect(getAncestorIds(tree, 3)).toEqual([1, 2]);
    expect(getAncestorIds(tree, 1)).toEqual([]);
  });

  it('lists the visible rows with their level and position for keyboard navigation', () => {
    expect(listVisibleRows(tree, new Set()).map((row) => row.node.id)).toEqual([1, 5]);

    const rows = listVisibleRows(tree, new Set([1, 2]));
    expect(rows.map((row) => row.node.id)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.find((row) => row.node.id === 3)).toMatchObject({
      level: 3,
      parentId: 2,
      setSize: 1,
      posInSet: 1,
    });
    expect(rows.find((row) => row.node.id === 4)).toMatchObject({
      level: 2,
      parentId: 1,
      setSize: 2,
      posInSet: 2,
    });
  });

  it('does not show children of a collapsed folder even when they are expanded', () => {
    expect(listVisibleRows(tree, new Set([2])).map((row) => row.node.id)).toEqual([1, 5]);
  });
});

describe('deep trails', () => {
  const trail = (length: number) => Array.from({ length }, (_, index) => `L${index + 1}`);

  it('keeps short breadcrumbs inline and collapses long ones to parent and current', () => {
    expect(collapseBreadcrumb([])).toEqual({ hidden: [], visible: [] });
    expect(collapseBreadcrumb(trail(4))).toEqual({ hidden: [], visible: trail(4) });
    expect(collapseBreadcrumb(trail(5))).toEqual({
      hidden: ['L1', 'L2', 'L3'],
      visible: ['L4', 'L5'],
    });
    expect(collapseBreadcrumb(trail(20))).toEqual({
      hidden: trail(18),
      visible: ['L19', 'L20'],
    });
  });

  it('abbreviates long paths to the first name, an ellipsis and the last two', () => {
    expect(abbreviateNames([])).toEqual([]);
    expect(abbreviateNames(trail(4))).toEqual(trail(4));
    expect(abbreviateNames(trail(5))).toEqual(['L1', '…', 'L4', 'L5']);
    expect(abbreviateNames(trail(20))).toEqual(['L1', '…', 'L19', 'L20']);
  });
});

describe('folder move targets', () => {
  // Same shape as above, with real parents and depths: Projects > Alpha > Docs, Projects > Beta,
  // and Archive at the top level.
  const folder = (
    id: number,
    name: string,
    parentId: number | null,
    depth: number,
    children: FolderNode[] = []
  ): FolderNode => ({ id, name, path: '', order: 0, parentId, depth, itemCount: 0, children });
  const docs = folder(3, 'Docs', 2, 3);
  const alpha = folder(2, 'Alpha', 1, 2, [docs]);
  const beta = folder(4, 'Beta', 1, 2);
  const projects = folder(1, 'Projects', null, 1, [alpha, beta]);
  const archive = folder(5, 'Archive', null, 1);
  const nodes = [projects, archive];

  it('measures how many levels a folder and its subfolders take', () => {
    expect(subtreeHeight(docs)).toBe(1);
    expect(subtreeHeight(alpha)).toBe(2);
    expect(subtreeHeight(projects)).toBe(3);
  });

  it('allows moves that keep the subtree within the depth limit', () => {
    expect(getFolderMoveBlock(nodes, alpha, null, 3)).toBeNull();
    expect(getFolderMoveBlock(nodes, alpha, 5, 3)).toBeNull();
    expect(getFolderMoveBlock(nodes, archive, 4, 3)).toBeNull();
  });

  it('blocks the current parent, the folder itself and its subfolders', () => {
    expect(getFolderMoveBlock(nodes, alpha, 1, 3)).toBe('current');
    expect(getFolderMoveBlock(nodes, archive, null, 3)).toBe('current');
    expect(getFolderMoveBlock(nodes, alpha, 2, 3)).toBe('self');
    expect(getFolderMoveBlock(nodes, alpha, 3, 3)).toBe('descendant');
    expect(getFolderMoveBlock(nodes, projects, 3, 3)).toBe('descendant');
  });

  it('blocks targets that would nest the subtree deeper than the limit', () => {
    // Beta is at depth 2 and Alpha takes two levels: 2 + 2 > 3.
    expect(getFolderMoveBlock(nodes, alpha, 4, 3)).toBe('depth');
    expect(getFolderMoveBlock(nodes, archive, 3, 3)).toBe('depth');
    // A higher limit makes the same move valid.
    expect(getFolderMoveBlock(nodes, alpha, 4, 4)).toBeNull();
  });
});
