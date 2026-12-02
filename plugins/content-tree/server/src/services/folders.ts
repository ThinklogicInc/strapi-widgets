import type { Core } from '@strapi/strapi';

import { FOLDER_UID, MAX_FOLDERS, PLUGIN_ID } from '../constants';
import { NotFoundError, ValidationError } from '../utils/errors';
import {
  ancestorIdsFromPath,
  buildTree,
  childPath,
  compareSiblings,
  depthFromPath,
  isDescendantPath,
  rebasePath,
  reorderSiblings,
  subtreeHeight,
} from '../utils/tree';
import { runTreeChange } from '../utils/tree-change';
import type { ActorContext, FolderNode, FolderRecord } from '../utils/types';
import { normalizeFolderName } from '../utils/validation';

const FOLDER_FIELDS = ['id', 'name', 'path', 'order'] as const;
const FOLDER_POPULATE = { parent: { select: ['id'] } };
const SIBLING_ORDER = [{ order: 'asc' }, { name: 'asc' }, { id: 'asc' }];

export interface CreateFolderInput {
  name: unknown;
  parentId: number | null;
}

export interface UpdateFolderInput {
  name?: unknown;
  parentId?: number | null;
  order?: number;
}

const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

/** `name`, or `name (2)`, `name (3)`... whichever is not taken (case-insensitive). */
export const uniqueName = (name: string, taken: string[]): string => {
  if (!taken.some((existing) => sameName(existing, name))) {
    return name;
  }
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${name} (${suffix})`;
    if (!taken.some((existing) => sameName(existing, candidate))) {
      return candidate;
    }
  }
};

const nextOrder = (siblings: Array<{ order: number }>) =>
  siblings.length === 0 ? 0 : Math.max(...siblings.map((sibling) => sibling.order)) + 1;

/**
 * Folder tree operations. Every mutation runs through `runTreeChange` (utils/tree-change.ts), so
 * the checks it makes (depth, no cycles, unique sibling names, next order) and its writes cannot
 * be interleaved with another change, in this Strapi process or in another instance.
 */
const folders = ({ strapi }: { strapi: Core.Strapi }) => {
  const query = () => strapi.db.query(FOLDER_UID as any);
  const settingsService = () => strapi.plugin(PLUGIN_ID).service('settings');
  const itemsService = () => strapi.plugin(PLUGIN_ID).service('items');

  const findAll = async (): Promise<FolderRecord[]> => {
    const records = (await query().findMany({
      select: [...FOLDER_FIELDS],
      populate: FOLDER_POPULATE,
      orderBy: SIBLING_ORDER,
      limit: MAX_FOLDERS,
    })) as FolderRecord[];

    if (records.length >= MAX_FOLDERS) {
      strapi.log.warn(
        `[content-tree] folder count reached the limit of ${MAX_FOLDERS}; additional folders are not listed`
      );
    }
    return records;
  };

  const findOne = async (id: number): Promise<FolderRecord | null> => {
    const record = await query().findOne({
      where: { id },
      select: [...FOLDER_FIELDS],
      populate: FOLDER_POPULATE,
    });
    return (record as FolderRecord | null) ?? null;
  };

  const findOneOrFail = async (id: number): Promise<FolderRecord> => {
    const record = await findOne(id);
    if (!record) {
      throw new NotFoundError('Folder not found');
    }
    return record;
  };

  /** Every folder below `folder`, selected by materialized path. */
  const findDescendants = async (folder: FolderRecord): Promise<FolderRecord[]> =>
    (await query().findMany({
      where: { path: { $startsWith: `${folder.path}/` } },
      select: [...FOLDER_FIELDS],
      populate: FOLDER_POPULATE,
    })) as FolderRecord[];

  const findSiblings = async (parentId: number | null): Promise<FolderRecord[]> => {
    const records = (await query().findMany({
      where: parentId === null ? { parent: { id: { $null: true } } } : { parent: { id: parentId } },
      select: [...FOLDER_FIELDS],
      populate: FOLDER_POPULATE,
      orderBy: SIBLING_ORDER,
      limit: MAX_FOLDERS,
    })) as FolderRecord[];
    return records.sort(compareSiblings);
  };

  const assertUniqueSiblingName = async (
    parentId: number | null,
    name: string,
    excludeId?: number
  ) => {
    const siblings = await findSiblings(parentId);
    if (siblings.some((sibling) => sibling.id !== excludeId && sameName(sibling.name, name))) {
      throw new ValidationError(`A folder named "${name}" already exists at this level`);
    }
  };

  const assertDepth = (depth: number, maxDepth: number) => {
    if (depth > maxDepth) {
      throw new ValidationError(
        `Folders cannot be nested deeper than ${maxDepth} level${maxDepth === 1 ? '' : 's'}`
      );
    }
  };

  const renumber = async (siblings: FolderRecord[]) => {
    for (const [index, sibling] of siblings.entries()) {
      if (sibling.order !== index) {
        await query().update({ where: { id: sibling.id }, data: { order: index } });
      }
    }
  };

  const createFolder = async (input: CreateFolderInput, actor: ActorContext) => {
    const name = normalizeFolderName(input.name);
    const parent = input.parentId === null ? null : await findOneOrFail(input.parentId);
    const maxDepth: number = await settingsService().getMaxDepth();

    if ((await query().count({})) >= MAX_FOLDERS) {
      throw new ValidationError(`The tree is limited to ${MAX_FOLDERS} folders`);
    }
    assertDepth((parent ? depthFromPath(parent.path) : 0) + 1, maxDepth);
    await assertUniqueSiblingName(parent?.id ?? null, name);
    const order = nextOrder(await findSiblings(parent?.id ?? null));

    const created = await strapi.db.transaction(async () => {
      // The path contains the new id, so it is written in a second step. The placeholder is
      // unique per insert so that it never collides with the unique index on `path`.
      const inserted = (await query().create({
        data: {
          name,
          order,
          path: `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          parent: parent ? parent.id : null,
        },
      })) as FolderRecord;

      return (await query().update({
        where: { id: inserted.id },
        data: { path: childPath(parent?.path, inserted.id) },
        select: [...FOLDER_FIELDS],
        populate: FOLDER_POPULATE,
      })) as FolderRecord;
    });

    strapi.log.info(
      `[content-tree] folder ${created.id} created under ${parent?.id ?? 'root'} by user ${actor.userId ?? 'unknown'}`
    );
    return created;
  };

  const updateFolder = async (id: number, input: UpdateFolderInput, actor: ActorContext) => {
    const folder = await findOneOrFail(id);
    const currentParentId = folder.parent?.id ?? null;
    const data: Record<string, unknown> = {};
    const changes: string[] = [];

    const isMove = input.parentId !== undefined && input.parentId !== currentParentId;
    const targetParentId = isMove ? (input.parentId as number | null) : currentParentId;
    let targetParent: FolderRecord | null = null;

    if (isMove) {
      if (targetParentId === folder.id) {
        throw new ValidationError('A folder cannot be moved into itself');
      }
      if (targetParentId !== null) {
        targetParent = await findOneOrFail(targetParentId);
        if (isDescendantPath(targetParent.path, folder.path)) {
          throw new ValidationError('A folder cannot be moved into one of its subfolders');
        }
      }
    }

    const name = input.name !== undefined ? normalizeFolderName(input.name) : folder.name;
    if (name !== folder.name || isMove) {
      await assertUniqueSiblingName(targetParentId, name, folder.id);
    }
    if (name !== folder.name) {
      data.name = name;
      changes.push('renamed');
    }

    const descendants = isMove ? await findDescendants(folder) : [];
    if (isMove) {
      const maxDepth: number = await settingsService().getMaxDepth();
      const parentDepth = targetParent ? depthFromPath(targetParent.path) : 0;
      assertDepth(parentDepth + subtreeHeight(folder, descendants), maxDepth);
      changes.push(`moved to ${targetParentId ?? 'root'}`);
    }

    const updated = await strapi.db.transaction(async () => {
      if (isMove) {
        const newPath = childPath(targetParent?.path, folder.id);
        await query().update({
          where: { id: folder.id },
          data: {
            ...data,
            parent: targetParentId,
            path: newPath,
            order: nextOrder(await findSiblings(targetParentId)),
          },
        });
        for (const descendant of descendants) {
          await query().update({
            where: { id: descendant.id },
            data: { path: rebasePath(descendant.path, folder.path, newPath) },
          });
        }
      } else if (Object.keys(data).length > 0) {
        await query().update({ where: { id: folder.id }, data });
      }

      if (input.order !== undefined) {
        const siblings = await findSiblings(targetParentId);
        await renumber(reorderSiblings(siblings, folder.id, input.order));
        changes.push(`reordered to ${input.order}`);
      }

      return findOneOrFail(folder.id);
    });

    if (changes.length > 0) {
      strapi.log.info(
        `[content-tree] folder ${folder.id} ${changes.join(', ')} by user ${actor.userId ?? 'unknown'}`
      );
    }
    return updated;
  };

  const deleteFolder = async (id: number, actor: ActorContext) => {
    const folder = await findOneOrFail(id);
    const parentId = folder.parent?.id ?? null;
    const parent = parentId === null ? null : await findOneOrFail(parentId);
    const descendants = await findDescendants(folder);
    const children = descendants.filter((candidate) => candidate.parent?.id === folder.id);

    // Subfolders move up one level; one whose name is already taken there gets a suffix.
    const taken = (await findSiblings(parentId))
      .filter((sibling) => sibling.id !== folder.id)
      .map((sibling) => sibling.name);
    const renames = new Map<number, string>();
    for (const child of children) {
      const name = uniqueName(child.name, taken);
      taken.push(name);
      if (name !== child.name) {
        renames.set(child.id, name);
      }
    }

    await strapi.db.transaction(async () => {
      for (const child of children) {
        const rename = renames.get(child.id);
        await query().update({
          where: { id: child.id },
          data: { parent: parentId, ...(rename ? { name: rename } : {}) },
        });
      }
      for (const descendant of descendants) {
        await query().update({
          where: { id: descendant.id },
          data: { path: rebasePath(descendant.path, folder.path, parent?.path ?? '') },
        });
      }

      await itemsService().reparentFolderItems(folder.id, parentId);
      await query().delete({ where: { id: folder.id } });
      await renumber(await findSiblings(parentId));
    });

    strapi.log.info(
      `[content-tree] folder ${folder.id} deleted (contents moved to ${parentId ?? 'root'}) by user ${actor.userId ?? 'unknown'}`
    );
    return folder;
  };

  return {
    findAll,
    findOne,

    /** Depth of the deepest folder (1 for top-level folders), or 0 when there are none. */
    async getDeepestLevel(): Promise<number> {
      const folders = await findAll();
      return folders.reduce((deepest, folder) => Math.max(deepest, depthFromPath(folder.path)), 0);
    },

    findOneOrFail,
    findSiblings,

    /** Ancestors of a folder, outermost first (without the folder itself). */
    async getAncestors(folder: FolderRecord): Promise<FolderRecord[]> {
      const ids = ancestorIdsFromPath(folder.path);
      if (ids.length === 0) {
        return [];
      }
      const records = (await query().findMany({
        where: { id: { $in: ids } },
        select: [...FOLDER_FIELDS],
        populate: FOLDER_POPULATE,
      })) as FolderRecord[];
      const byId = new Map(records.map((record) => [record.id, record]));
      return ids
        .map((id) => byId.get(id))
        .filter((record): record is FolderRecord => Boolean(record));
    },

    /**
     * The whole tree with per-folder entry counts. Counts include the enabled content types, or
     * only `contentTypes` among them when given (controllers pass the types the user can read).
     */
    async getTree({ contentTypes }: { contentTypes?: string[] } = {}): Promise<FolderNode[]> {
      const [records, enabled] = await Promise.all([
        findAll(),
        settingsService().getEnabledContentTypes(),
      ]);
      const enabledUids: string[] = enabled.map((type: { uid: string }) => type.uid);
      const counted = contentTypes
        ? enabledUids.filter((uid) => contentTypes.includes(uid))
        : enabledUids;
      const counts: Map<number, number> = await itemsService().countByFolder(counted);
      return buildTree(records, counts);
    },

    create(input: CreateFolderInput, actor: ActorContext = {}): Promise<FolderRecord> {
      return runTreeChange(strapi, () => createFolder(input, actor));
    },

    update(id: number, input: UpdateFolderInput, actor: ActorContext = {}): Promise<FolderRecord> {
      return runTreeChange(strapi, () => updateFolder(id, input, actor));
    },

    /**
     * Deletes a folder. Subfolders and entries move to the deleted folder's parent (or to the
     * root, which for entries means their placement rows are removed). No content is deleted.
     */
    delete(id: number, actor: ActorContext = {}): Promise<FolderRecord> {
      return runTreeChange(strapi, () => deleteFolder(id, actor));
    },
  };
};

export default folders;
