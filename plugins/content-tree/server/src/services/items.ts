import type { Core } from '@strapi/strapi';

import { FOLDER_ITEM_UID, PLUGIN_ID } from '../constants';
import { NotFoundError, ValidationError } from '../utils/errors';
import { runTreeChange } from '../utils/tree-change';
import type { ActorContext, EntryRef, FolderItemRecord, FolderRecord } from '../utils/types';

const ITEM_FIELDS = ['id', 'contentType', 'entryDocumentId', 'order'] as const;

export interface Placement {
  folder: FolderRecord;
  ancestors: FolderRecord[];
  order: number;
}

export interface OrphanReport {
  missingContentType: FolderItemRecord[];
  missingEntry: FolderItemRecord[];
}

const items = ({ strapi }: { strapi: Core.Strapi }) => {
  const query = () => strapi.db.query(FOLDER_ITEM_UID as any);
  const foldersService = () => strapi.plugin(PLUGIN_ID).service('folders');

  const contentTypeExists = (uid: string) => Boolean((strapi.contentTypes as any)[uid]);

  const entryExists = async (ref: EntryRef): Promise<boolean> => {
    if (!contentTypeExists(ref.contentType)) {
      return false;
    }
    const row = await strapi.db.query(ref.contentType as any).findOne({
      where: { documentId: ref.documentId },
      select: ['id'],
    });
    return Boolean(row);
  };

  const findByFolder = async (
    folderId: number,
    contentType?: string
  ): Promise<FolderItemRecord[]> =>
    (await query().findMany({
      where: { folder: { id: folderId }, ...(contentType ? { contentType } : {}) },
      select: [...ITEM_FIELDS],
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    })) as FolderItemRecord[];

  const findByEntry = async (ref: EntryRef): Promise<FolderItemRecord | null> =>
    ((await query().findOne({
      where: { contentType: ref.contentType, entryDocumentId: ref.documentId },
      select: [...ITEM_FIELDS],
      populate: { folder: { select: ['id'] } },
    })) as FolderItemRecord | null) ?? null;

  /** Table and join column names from the database metadata, with safe fallbacks. */
  const tableInfo = () => {
    const meta: any = strapi.db.metadata.get(FOLDER_ITEM_UID as any);
    return {
      tableName: (meta?.tableName as string) ?? 'content_tree_folder_items',
      folderColumn: (meta?.attributes?.folder?.joinColumn?.name as string) ?? 'folder_id',
      contentTypeColumn: (meta?.attributes?.contentType?.columnName as string) ?? 'content_type',
    };
  };

  const moveUnlocked = async (
    refs: EntryRef[],
    targetFolderId: number | null,
    actor: ActorContext = {}
  ): Promise<{ moved: number }> => {
    const settingsService = strapi.plugin(PLUGIN_ID).service('settings');
    const enabled = new Set(
      (await settingsService.getEnabledContentTypes()).map((type: { uid: string }) => type.uid)
    );

    for (const ref of refs) {
      if (!enabled.has(ref.contentType)) {
        throw new ValidationError(`Content type ${ref.contentType} is not enabled for the tree`);
      }
      if (!(await entryExists(ref))) {
        throw new NotFoundError(`Entry ${ref.contentType} ${ref.documentId} was not found`);
      }
    }

    const target: FolderRecord | null =
      targetFolderId === null ? null : await foldersService().findOneOrFail(targetFolderId);

    await strapi.db.transaction(async () => {
      if (target === null) {
        for (const ref of refs) {
          await query().deleteMany({
            where: { contentType: ref.contentType, entryDocumentId: ref.documentId },
          });
        }
        return;
      }

      const existing = await findByFolder(target.id);
      let nextOrder = existing.length === 0 ? 0 : Math.max(...existing.map((row) => row.order)) + 1;

      for (const ref of refs) {
        const current = await findByEntry(ref);
        if (current?.folder?.id === target.id) {
          continue;
        }
        if (current) {
          await query().update({
            where: { id: current.id },
            data: { folder: target.id, order: nextOrder },
          });
        } else {
          await query().create({
            data: {
              folder: target.id,
              contentType: ref.contentType,
              entryDocumentId: ref.documentId,
              order: nextOrder,
            },
          });
        }
        nextOrder += 1;
      }
    });

    strapi.log.info(
      `[content-tree] ${refs.length} entr${refs.length === 1 ? 'y' : 'ies'} moved to folder ${target?.id ?? 'root'} by user ${actor.userId ?? 'unknown'}`
    );
    return { moved: refs.length };
  };

  const reorderUnlocked = async (
    folderId: number,
    refs: EntryRef[],
    actor: ActorContext = {}
  ): Promise<void> => {
    await foldersService().findOneOrFail(folderId);
    const rows = await findByFolder(folderId);
    const indexByKey = new Map(
      rows.map((row, index) => [`${row.contentType}:${row.entryDocumentId}`, index])
    );

    const listedIndexes: number[] = [];
    for (const ref of refs) {
      const index = indexByKey.get(`${ref.contentType}:${ref.documentId}`);
      if (index === undefined) {
        throw new ValidationError(
          `Entry ${ref.contentType} ${ref.documentId} is not in folder ${folderId}`
        );
      }
      listedIndexes.push(index);
    }

    const positions = [...listedIndexes].sort((a, b) => a - b);
    const next = [...rows];
    positions.forEach((position, sequence) => {
      next[position] = rows[listedIndexes[sequence]];
    });

    await strapi.db.transaction(async () => {
      for (const [index, row] of next.entries()) {
        if (row.order !== index) {
          await query().update({ where: { id: row.id }, data: { order: index } });
        }
      }
    });

    strapi.log.info(
      `[content-tree] entries reordered in folder ${folderId} by user ${actor.userId ?? 'unknown'}`
    );
  };

  return {
    findByFolder,
    findByEntry,

    /** Document ids placed in a folder for one content type, in manual order. */
    async listOrderedDocumentIds(folderId: number, contentType: string): Promise<string[]> {
      const rows = await findByFolder(folderId, contentType);
      return rows.map((row) => row.entryDocumentId);
    },

    /** Document ids of a content type placed in any folder (the complement is the root). */
    async listPlacedDocumentIds(contentType: string): Promise<string[]> {
      const rows = (await query().findMany({
        where: { contentType },
        select: ['entryDocumentId'],
      })) as Pick<FolderItemRecord, 'entryDocumentId'>[];
      return rows.map((row) => row.entryDocumentId);
    },

    /**
     * Number of placements per content type, including types that are not enabled (their
     * placements are kept, so re-enabling a type restores its entries to their folders).
     */
    async countByContentType(): Promise<Record<string, number>> {
      const rows = (await query().findMany({ select: ['contentType'] })) as Pick<
        FolderItemRecord,
        'contentType'
      >[];
      const counts: Record<string, number> = {};
      for (const row of rows) {
        counts[row.contentType] = (counts[row.contentType] ?? 0) + 1;
      }
      return counts;
    },

    /** Number of placed entries per folder, counting only the given content types. */
    async countByFolder(contentTypes: string[]): Promise<Map<number, number>> {
      const counts = new Map<number, number>();
      if (contentTypes.length === 0) {
        return counts;
      }
      const { tableName, folderColumn, contentTypeColumn } = tableInfo();
      const rows: Array<Record<string, unknown>> = await strapi.db
        .connection(tableName)
        .select(folderColumn)
        .count('* as count')
        .whereIn(contentTypeColumn, contentTypes)
        .whereNotNull(folderColumn)
        .groupBy(folderColumn);

      for (const row of rows) {
        counts.set(Number(row[folderColumn]), Number(row.count));
      }
      return counts;
    },

    /** Number of placed entries of one content type inside a folder. */
    async countInFolder(folderId: number, contentType: string): Promise<number> {
      return query().count({ where: { folder: { id: folderId }, contentType } });
    },

    /** Where an entry lives: its folder and ancestors, or null for the root. */
    async lookup(ref: EntryRef): Promise<Placement | null> {
      const item = await findByEntry(ref);
      if (!item?.folder?.id) {
        return null;
      }
      const folder: FolderRecord | null = await foldersService().findOne(item.folder.id);
      if (!folder) {
        return null;
      }
      const ancestors: FolderRecord[] = await foldersService().getAncestors(folder);
      return { folder, ancestors, order: item.order };
    },

    /**
     * Places entries in a folder (or in the root when `targetFolderId` is null).
     * Entries are validated against the enabled content types and must exist.
     */
    move(
      refs: EntryRef[],
      targetFolderId: number | null,
      actor: ActorContext = {}
    ): Promise<{ moved: number }> {
      return runTreeChange(strapi, () => moveUnlocked(refs, targetFolderId, actor));
    },

    /**
     * Applies a manual order to some entries of one folder. The listed entries take, in the
     * given sequence, the positions they currently occupy; entries that are not listed keep
     * their positions. This lets a client reorder one page without knowing the whole folder.
     */
    reorder(folderId: number, refs: EntryRef[], actor: ActorContext = {}): Promise<void> {
      return runTreeChange(strapi, () => reorderUnlocked(folderId, refs, actor));
    },

    /** Moves all placements of a folder to another folder, or removes them for the root. Used by folder deletion. */
    async reparentFolderItems(folderId: number, targetFolderId: number | null): Promise<void> {
      if (targetFolderId === null) {
        await query().deleteMany({ where: { folder: { id: folderId } } });
        return;
      }
      const targetRows = await findByFolder(targetFolderId);
      let nextOrder =
        targetRows.length === 0 ? 0 : Math.max(...targetRows.map((row) => row.order)) + 1;
      const rows = await findByFolder(folderId);
      for (const row of rows) {
        await query().update({
          where: { id: row.id },
          data: { folder: targetFolderId, order: nextOrder },
        });
        nextOrder += 1;
      }
    },

    /** Removes the placement of a deleted entry. Called from the document service middleware. */
    async removeForEntry(ref: EntryRef): Promise<number> {
      const result = (await query().deleteMany({
        where: { contentType: ref.contentType, entryDocumentId: ref.documentId },
      })) as { count?: number } | undefined;
      return result?.count ?? 0;
    },

    /** Placements whose content type or entry no longer exists. */
    async findOrphans(): Promise<OrphanReport> {
      const rows = (await query().findMany({
        select: [...ITEM_FIELDS],
        populate: { folder: { select: ['id'] } },
      })) as FolderItemRecord[];

      const report: OrphanReport = { missingContentType: [], missingEntry: [] };
      const existsCache = new Map<string, boolean>();

      for (const row of rows) {
        if (!contentTypeExists(row.contentType)) {
          report.missingContentType.push(row);
          continue;
        }
        const key = `${row.contentType}:${row.entryDocumentId}`;
        let exists = existsCache.get(key);
        if (exists === undefined) {
          exists = await entryExists({
            contentType: row.contentType,
            documentId: row.entryDocumentId,
          });
          existsCache.set(key, exists);
        }
        if (!exists) {
          report.missingEntry.push(row);
        }
      }
      return report;
    },

    async purgeOrphans(actor: ActorContext = {}): Promise<{ removed: number }> {
      const report = await this.findOrphans();
      const ids = [...report.missingContentType, ...report.missingEntry].map((row) => row.id);
      if (ids.length > 0) {
        await query().deleteMany({ where: { id: { $in: ids } } });
      }
      strapi.log.info(
        `[content-tree] ${ids.length} orphaned placement(s) purged by user ${actor.userId ?? 'unknown'}`
      );
      return { removed: ids.length };
    },
  };
};

export default items;
