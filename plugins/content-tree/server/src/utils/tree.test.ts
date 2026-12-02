import { describe, expect, it } from 'vitest';
import {
  ancestorIdsFromPath,
  buildTree,
  childPath,
  depthFromPath,
  findNode,
  isDescendantPath,
  rebasePath,
  reorderSiblings,
  subtreeHeight,
} from './tree';

import type { FolderRecord } from './types';

const folder = (
  id: number,
  path: string,
  parent: number | null,
  name = `F${id}`,
  order = 0
): FolderRecord => ({
  id,
  name,
  path,
  order,
  parent: parent === null ? null : { id: parent },
});

describe('tree utils', () => {
  describe('paths', () => {
    it('computes depth from a materialized path', () => {
      expect(depthFromPath('/3')).toBe(1);
      expect(depthFromPath('/3/7')).toBe(2);
      expect(depthFromPath('/3/7/12')).toBe(3);
    });

    it('extracts ancestor ids, outermost first', () => {
      expect(ancestorIdsFromPath('/3/7/12')).toEqual([3, 7]);
      expect(ancestorIdsFromPath('/3')).toEqual([]);
    });

    it('builds a child path from a parent path', () => {
      expect(childPath(null, 5)).toBe('/5');
      expect(childPath(undefined, 5)).toBe('/5');
      expect(childPath('/3', 5)).toBe('/3/5');
    });

    it('detects descendants without matching id prefixes', () => {
      expect(isDescendantPath('/3/7', '/3')).toBe(true);
      expect(isDescendantPath('/37', '/3')).toBe(false);
      expect(isDescendantPath('/3', '/3')).toBe(false);
    });

    it('rebases a descendant path when its ancestor moves', () => {
      expect(rebasePath('/3/7/12', '/3/7', '/9/7')).toBe('/9/7/12');
      expect(rebasePath('/3/7/12', '/3/7', '/7')).toBe('/7/12');
    });
  });

  describe('buildTree', () => {
    const records = [
      folder(1, '/1', null, 'Zeta', 1),
      folder(2, '/2', null, 'Alpha', 0),
      folder(3, '/1/3', 1, 'Child B', 1),
      folder(4, '/1/4', 1, 'Child A', 0),
      folder(5, '/1/3/5', 3, 'Grandchild'),
    ];

    it('nests children under their parents and sorts siblings by order then name', () => {
      const tree = buildTree(records);
      expect(tree.map((node) => node.name)).toEqual(['Alpha', 'Zeta']);
      const zeta = tree[1];
      expect(zeta.children.map((node) => node.name)).toEqual(['Child A', 'Child B']);
      expect(zeta.children[1].children[0].name).toBe('Grandchild');
      expect(zeta.children[1].children[0].depth).toBe(3);
    });

    it('applies item counts and defaults to zero', () => {
      const tree = buildTree(records, new Map([[3, 4]]));
      expect(findNode(tree, 3)?.itemCount).toBe(4);
      expect(findNode(tree, 1)?.itemCount).toBe(0);
    });

    it('attaches folders with a missing parent at the top level', () => {
      const tree = buildTree([folder(9, '/8/9', 8, 'Orphan')]);
      expect(tree).toHaveLength(1);
      expect(tree[0].name).toBe('Orphan');
    });
  });

  describe('subtreeHeight', () => {
    const all = [
      folder(1, '/1', null),
      folder(2, '/1/2', 1),
      folder(3, '/1/2/3', 2),
      folder(4, '/4', null),
    ];

    it('is 1 for a leaf and counts nested levels otherwise', () => {
      expect(subtreeHeight(all[3], all)).toBe(1);
      expect(subtreeHeight(all[1], all)).toBe(2);
      expect(subtreeHeight(all[0], all)).toBe(3);
    });
  });

  describe('reorderSiblings', () => {
    const siblings = [{ id: 1 }, { id: 2 }, { id: 3 }];

    it('moves an item to the requested index', () => {
      expect(reorderSiblings(siblings, 3, 0).map((s) => s.id)).toEqual([3, 1, 2]);
      expect(reorderSiblings(siblings, 1, 2).map((s) => s.id)).toEqual([2, 3, 1]);
    });

    it('clamps out-of-range indexes and ignores unknown ids', () => {
      expect(reorderSiblings(siblings, 1, 99).map((s) => s.id)).toEqual([2, 3, 1]);
      expect(reorderSiblings(siblings, 1, -5).map((s) => s.id)).toEqual([1, 2, 3]);
      expect(reorderSiblings(siblings, 42, 0)).toBe(siblings);
    });
  });

  describe('buildTree with a parent cycle', () => {
    it('keeps every folder reachable', () => {
      const records = [
        { id: 1, name: 'X', path: '/2/1', order: 0, parent: { id: 2 } },
        { id: 2, name: 'Y', path: '/1/2', order: 0, parent: { id: 1 } },
        { id: 3, name: 'Z', path: '/3', order: 0, parent: null },
      ];
      const tree = buildTree(records);
      const ids: number[] = [];
      const walk = (nodes: any[]) =>
        nodes.forEach((node) => {
          ids.push(node.id);
          walk(node.children);
        });
      walk(tree);
      expect(ids.sort()).toEqual([1, 2, 3]);
    });
  });
});
