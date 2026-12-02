import type { FolderNode, FolderRecord } from './types';

export const ROOT_PATH = '';

/** Depth of a folder from its materialized path: "/3" is 1, "/3/7" is 2. */
export const depthFromPath = (path: string): number =>
  path.split('/').filter((segment) => segment !== '').length;

/** Ancestor ids from a materialized path, excluding the folder itself, outermost first. */
export const ancestorIdsFromPath = (path: string): number[] => {
  const ids = path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => Number(segment));
  return ids.slice(0, -1);
};

export const childPath = (parentPath: string | null | undefined, id: number): string =>
  `${parentPath ?? ROOT_PATH}/${id}`;

export const isDescendantPath = (candidatePath: string, ancestorPath: string): boolean =>
  candidatePath.startsWith(`${ancestorPath}/`);

/**
 * Rewrites a descendant path when its ancestor moves from `oldPrefix` to `newPrefix`.
 * `oldPrefix` must be the ancestor's full path; `newPrefix` the ancestor's new full path.
 */
export const rebasePath = (path: string, oldPrefix: string, newPrefix: string): string =>
  `${newPrefix}${path.slice(oldPrefix.length)}`;

/** Sorts by `order` then by name (case-insensitive) then id, for stable sibling ordering. */
export const compareSiblings = <T extends { order: number; name: string; id: number }>(
  a: T,
  b: T
): number =>
  a.order - b.order ||
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
  a.id - b.id;

/**
 * Builds a nested tree from flat folder records. Folders whose parent is missing (an orphan
 * created outside the plugin) or that sit in a parent cycle are attached at the top level so they
 * stay reachable.
 */
export const buildTree = (
  records: FolderRecord[],
  itemCounts: Map<number, number> = new Map()
): FolderNode[] => {
  const nodes = new Map<number, FolderNode>();

  for (const record of records) {
    nodes.set(record.id, {
      id: record.id,
      name: record.name,
      path: record.path,
      order: record.order ?? 0,
      parentId: record.parent?.id ?? null,
      depth: depthFromPath(record.path),
      itemCount: itemCounts.get(record.id) ?? 0,
      children: [],
    });
  }

  const roots: FolderNode[] = [];

  for (const node of nodes.values()) {
    const parent = node.parentId !== null ? nodes.get(node.parentId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // A parent cycle (only possible through a lost race or a manual database edit) would leave its
  // folders unreachable from the top level. Attach the shallowest folder of each cycle at the top
  // level so everything stays visible and can be moved back into place.
  const reachable = new Set<number>();
  const mark = (node: FolderNode) => {
    if (reachable.has(node.id)) {
      return;
    }
    reachable.add(node.id);
    node.children.forEach(mark);
  };
  roots.forEach(mark);
  const unreachable = [...nodes.values()]
    .filter((node) => !reachable.has(node.id))
    .sort((a, b) => a.depth - b.depth || a.id - b.id);
  for (const node of unreachable) {
    if (reachable.has(node.id)) {
      continue;
    }
    const parent = node.parentId !== null ? nodes.get(node.parentId) : undefined;
    if (parent) {
      parent.children = parent.children.filter((child) => child.id !== node.id);
    }
    roots.push(node);
    mark(node);
  }

  const sortRecursive = (list: FolderNode[]) => {
    list.sort(compareSiblings);
    for (const child of list) sortRecursive(child.children);
  };
  sortRecursive(roots);

  return roots;
};

/** Depth-first search for a node by id. */
export const findNode = (nodes: FolderNode[], id: number): FolderNode | undefined => {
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

/** Height of a subtree: 1 for a folder without children. */
export const subtreeHeight = (folder: FolderRecord, all: FolderRecord[]): number => {
  let deepest = depthFromPath(folder.path);
  for (const candidate of all) {
    if (isDescendantPath(candidate.path, folder.path)) {
      deepest = Math.max(deepest, depthFromPath(candidate.path));
    }
  }
  return deepest - depthFromPath(folder.path) + 1;
};

/** Places `movedId` at `targetIndex` among its siblings and returns the new order (ids). */
export const reorderSiblings = <T extends { id: number }>(
  siblings: T[],
  movedId: number,
  targetIndex: number
): T[] => {
  const moved = siblings.find((sibling) => sibling.id === movedId);
  if (!moved) {
    return siblings;
  }
  const others = siblings.filter((sibling) => sibling.id !== movedId);
  const index = Math.max(0, Math.min(targetIndex, others.length));
  return [...others.slice(0, index), moved, ...others.slice(index)];
};
