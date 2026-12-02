import type { Core } from '@strapi/strapi';

import { DEFAULT_PAGE_SIZE, MAX_MOVE_BATCH, MAX_PAGE_SIZE, PLUGIN_ID } from '../constants';
import { createContentManagerFind } from '../content-manager/find';
import { createListing, type ListedType, type PlacementSource } from '../listing';
import { ForbiddenError, ValidationError, withErrorHandling } from '../utils/errors';
import { canReadType, getActor } from '../utils/permissions';
import { findNode } from '../utils/tree';
import type { EntryRef, FolderNode, FolderRecord } from '../utils/types';
import {
  assertContentTypeUid,
  assertDocumentId,
  clampPageSize,
  parseEntryRefs,
  parseFolderId,
  parsePage,
} from '../utils/validation';

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const items = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin(PLUGIN_ID).service('items');
  const foldersService = () => strapi.plugin(PLUGIN_ID).service('folders');
  const settingsService = () => strapi.plugin(PLUGIN_ID).service('settings');

  const listingFor = (ctx: any) =>
    createListing({
      find: createContentManagerFind(strapi, ctx),
      placements: service() as unknown as PlacementSource,
    });

  const resolveFolder = async (raw: unknown): Promise<FolderRecord | null> => {
    const id = parseFolderId(raw, { allowNull: true });
    return id === null ? null : foldersService().findOneOrFail(id);
  };

  /** Enabled content types the user can read, with the attribute used as their display name. */
  const readableTypes = async (ctx: any): Promise<ListedType[]> => {
    const enabled: ListedType[] = await settingsService().getEnabledContentTypes();
    const readable = enabled.filter((type) => canReadType(ctx, type.uid));
    return Promise.all(
      readable.map(async (type) => ({
        ...type,
        nameField: await settingsService().getNameField(type.uid),
      }))
    );
  };

  const assertEnabledAndReadable = async (ctx: any, refs: Array<Pick<EntryRef, 'contentType'>>) => {
    for (const uid of new Set(refs.map((ref) => ref.contentType))) {
      if (!(await settingsService().isEnabled(uid))) {
        throw new ValidationError(`Content type ${uid} is not enabled for the tree`);
      }
      if (!canReadType(ctx, uid)) {
        throw new ForbiddenError('You are not allowed to read this content type');
      }
    }
  };

  return withErrorHandling({
    /**
     * Folder overview: the folder, its ancestors, subfolders and the number of entries per
     * enabled content type that the user can see.
     */
    async summary(ctx: any) {
      const folder = await resolveFolder(ctx.params.folderId);
      const locale = optionalString(ctx.query.locale);
      const types = await readableTypes(ctx);
      const listing = listingFor(ctx);

      const counted = [];
      for (const { nameField: _nameField, ...type } of types) {
        counted.push({
          ...type,
          count: await listing.countVisible(type, folder?.id ?? null, locale),
        });
      }

      const ancestors: FolderRecord[] = folder ? await foldersService().getAncestors(folder) : [];
      const tree: FolderNode[] = await foldersService().getTree({
        contentTypes: types.map((type) => type.uid),
      });
      const children = folder ? (findNode(tree, folder.id)?.children ?? []) : tree;

      ctx.body = {
        data: {
          folder,
          ancestors,
          children: children.map((child) => ({
            id: child.id,
            name: child.name,
            itemCount: child.itemCount,
            childCount: child.children.length,
            depth: child.depth,
          })),
          maxDepth: await settingsService().getMaxDepth(),
          types: counted,
        },
      };
    },

    /** One content type in a folder (or the root) with the Content Manager's query options. */
    async list(ctx: any) {
      const folder = await resolveFolder(ctx.params.folderId);
      const { type: rawType, ...query } = ctx.request.query ?? {};
      const uid = assertContentTypeUid(rawType);
      await assertEnabledAndReadable(ctx, [{ contentType: uid }]);

      const page = parsePage(query.page);
      const pageSize = clampPageSize(query.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
      ctx.body = await listingFor(ctx).listType(folder?.id ?? null, uid, query, page, pageSize);
    },

    /**
     * One list of a folder's entries across the enabled content types the user can read, with
     * common columns. Supports `_q`, `locale`, `page` and `pageSize`.
     */
    async entries(ctx: any) {
      const folder = await resolveFolder(ctx.params.folderId);
      const query = ctx.request.query ?? {};
      ctx.body = await listingFor(ctx).listMixed(folder?.id ?? null, await readableTypes(ctx), {
        search: optionalString(query._q),
        locale: optionalString(query.locale),
        page: parsePage(query.page),
        pageSize: clampPageSize(query.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
      });
    },

    async lookup(ctx: any) {
      const contentType = assertContentTypeUid(ctx.query.contentType);
      const documentId = assertDocumentId(ctx.query.documentId);
      if (!(await settingsService().isEnabled(contentType))) {
        ctx.body = { data: { enabled: false, placement: null } };
        return;
      }
      if (!canReadType(ctx, contentType)) {
        throw new ForbiddenError('You are not allowed to read this content type');
      }
      const placement = await service().lookup({ contentType, documentId });
      ctx.body = { data: { enabled: true, placement } };
    },

    async move(ctx: any) {
      const body = ctx.request.body ?? {};
      const refs = parseEntryRefs(body.entries, MAX_MOVE_BATCH);
      const targetFolderId = parseFolderId(body.targetFolderId, { allowNull: true });
      await assertEnabledAndReadable(ctx, refs);
      ctx.body = { data: await service().move(refs, targetFolderId, getActor(ctx)) };
    },

    async reorder(ctx: any) {
      const body = ctx.request.body ?? {};
      const folderId = parseFolderId(body.folderId) as number;
      const refs = parseEntryRefs(body.entries, MAX_PAGE_SIZE);
      await assertEnabledAndReadable(ctx, refs);
      await service().reorder(folderId, refs, getActor(ctx));
      ctx.body = { data: { ok: true } };
    },
  });
};

export default items;
