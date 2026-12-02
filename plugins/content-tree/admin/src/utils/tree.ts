import type { FolderNode } from '../types';

export const findNode = (nodes: FolderNode[], id: number | null): FolderNode | undefined => {
  if (id === null) {
    return undefined;
  }
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    const found = findNode(node.children, id);
    if (found) {
      return found;
    }
  }
  return undefined;
};

/** Ancestors of a folder, outermost first, followed by the folder itself. */
export const getBreadcrumb = (nodes: FolderNode[], id: number | null): FolderNode[] => {
  if (id === null) {
    return [];
  }
  const walk = (list: FolderNode[], trail: FolderNode[]): FolderNode[] | null => {
    for (const node of list) {
      const next = [...trail, node];
      if (node.id === id) {
        return next;
      }
      const found = walk(node.children, next);
      if (found) {
        return found;
      }
    }
    return null;
  };
  return walk(nodes, []) ?? [];
};

/** Folders a breadcrumb trail shows in full before it collapses. */
export const MAX_VISIBLE_CRUMBS = 4;

export interface CollapsedBreadcrumb<T> {
  /** Ancestors folded into a "…" menu, outermost first. Empty when nothing is hidden. */
  hidden: T[];
  /** Crumbs that stay inline after the root. */
  visible: T[];
}

/**
 * Collapses a long trail the way the Media Library does: once the trail (without the root) is
 * longer than `maxVisible`, only the parent and the current folder stay inline and the other
 * ancestors go behind a menu.
 */
export const collapseBreadcrumb = <T>(
  trail: T[],
  maxVisible = MAX_VISIBLE_CRUMBS
): CollapsedBreadcrumb<T> =>
  trail.length <= maxVisible
    ? { hidden: [], visible: trail }
    : { hidden: trail.slice(0, -2), visible: trail.slice(-2) };

/**
 * Shortens a list of folder names for one-line display to the first name, an ellipsis and the
 * last two. Lists of up to `maxSegments` names are returned as they are.
 */
export const abbreviateNames = (names: string[], maxSegments = MAX_VISIBLE_CRUMBS): string[] =>
  names.length <= maxSegments ? names : [names[0], '…', ...names.slice(-2)];

/** Ids of every ancestor of the given folder, so the tree can expand down to it. */
export const getAncestorIds = (nodes: FolderNode[], id: number | null): number[] =>
  getBreadcrumb(nodes, id)
    .slice(0, -1)
    .map((node) => node.id);

export interface VisibleRow {
  node: FolderNode;
  /** 1 for top-level folders. */
  level: number;
  parentId: number | null;
  setSize: number;
  posInSet: number;
}

/** The folders a tree currently shows (expanded branches only), in display order. */
export const listVisibleRows = (nodes: FolderNode[], expanded: Set<number>): VisibleRow[] => {
  const rows: VisibleRow[] = [];
  const walk = (list: FolderNode[], level: number, parentId: number | null) => {
    list.forEach((node, index) => {
      rows.push({ node, level, parentId, setSize: list.length, posInSet: index + 1 });
      if (node.children.length > 0 && expanded.has(node.id)) {
        walk(node.children, level + 1, node.id);
      }
    });
  };
  walk(nodes, 1, null);
  return rows;
};

/** Levels a folder occupies with its subfolders: 1 for a folder without subfolders. */
export const subtreeHeight = (node: FolderNode): number =>
  1 + node.children.reduce((deepest, child) => Math.max(deepest, subtreeHeight(child)), 0);

/** Why a folder cannot be moved to a target, or null when it can. */
export type FolderMoveBlock = 'current' | 'self' | 'descendant' | 'depth';

/**
 * Checks a target for moving `folder` (null is the root). Mirrors the server: no move into the
 * folder itself or one of its subfolders, and the moved subtree must fit within `maxDepth`.
 * Name clashes are left to the server, which reports them.
 */
export const getFolderMoveBlock = (
  nodes: FolderNode[],
  folder: FolderNode,
  targetId: number | null,
  maxDepth: number
): FolderMoveBlock | null => {
  if (targetId === folder.parentId) {
    return 'current';
  }
  if (targetId === folder.id) {
    return 'self';
  }
  if (targetId !== null && findNode(folder.children, targetId)) {
    return 'descendant';
  }
  const targetDepth = targetId === null ? 0 : (findNode(nodes, targetId)?.depth ?? 0);
  return targetDepth + subtreeHeight(folder) > maxDepth ? 'depth' : null;
};
