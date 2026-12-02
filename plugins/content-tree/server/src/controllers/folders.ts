import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../constants';
import { withErrorHandling } from '../utils/errors';
import { canReadType, getActor } from '../utils/permissions';
import { parseFolderId, parseOrder } from '../utils/validation';

const folders = ({ strapi }: { strapi: Core.Strapi }) =>
  withErrorHandling({
    async find(ctx: any) {
      // Entry counts only include content types the user can read.
      const enabled: Array<{ uid: string }> = await strapi
        .plugin(PLUGIN_ID)
        .service('settings')
        .getEnabledContentTypes();
      const contentTypes = enabled.map((type) => type.uid).filter((uid) => canReadType(ctx, uid));
      const tree = await strapi.plugin(PLUGIN_ID).service('folders').getTree({ contentTypes });
      ctx.body = { data: tree };
    },

    async create(ctx: any) {
      const body = ctx.request.body ?? {};
      const folder = await strapi
        .plugin(PLUGIN_ID)
        .service('folders')
        .create(
          {
            name: body.name,
            parentId: parseFolderId(body.parentId, { allowNull: true }),
          },
          getActor(ctx)
        );
      ctx.status = 201;
      ctx.body = { data: folder };
    },

    async update(ctx: any) {
      const id = parseFolderId(ctx.params.id) as number;
      const body = ctx.request.body ?? {};
      const folder = await strapi
        .plugin(PLUGIN_ID)
        .service('folders')
        .update(
          id,
          {
            name: body.name,
            parentId:
              body.parentId === undefined
                ? undefined
                : parseFolderId(body.parentId, { allowNull: true }),
            order: body.order === undefined ? undefined : parseOrder(body.order),
          },
          getActor(ctx)
        );
      ctx.body = { data: folder };
    },

    async delete(ctx: any) {
      const id = parseFolderId(ctx.params.id) as number;
      const folder = await strapi.plugin(PLUGIN_ID).service('folders').delete(id, getActor(ctx));
      ctx.body = { data: folder };
    },
  });

export default folders;
