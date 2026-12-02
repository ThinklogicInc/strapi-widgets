import type { Core } from '@strapi/strapi';

import { MAX_MAX_DEPTH, MIN_MAX_DEPTH, PLUGIN_ID } from '../constants';
import { withErrorHandling } from '../utils/errors';
import { getActor } from '../utils/permissions';

const settings = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin(PLUGIN_ID).service('settings');

  return withErrorHandling({
    async get(ctx: any) {
      const plugin = strapi.plugin(PLUGIN_ID);
      const [current, enabled, deepestFolderLevel, placements] = await Promise.all([
        service().get(),
        service().getEnabledContentTypes(),
        plugin.service('folders').getDeepestLevel(),
        plugin.service('items').countByContentType(),
      ]);
      ctx.body = {
        data: {
          ...current,
          enabledContentTypes: enabled,
          availableContentTypes: service()
            .getAvailableContentTypes()
            .map((type: { uid: string }) => ({ ...type, placedCount: placements[type.uid] ?? 0 })),
          deepestFolderLevel,
          minMaxDepth: MIN_MAX_DEPTH,
          maxMaxDepth: MAX_MAX_DEPTH,
        },
      };
    },

    async update(ctx: any) {
      const body = ctx.request.body ?? {};
      const updated = await service().set(
        { contentTypes: body.contentTypes, maxDepth: body.maxDepth },
        getActor(ctx)
      );
      ctx.body = { data: updated };
    },

    async orphans(ctx: any) {
      const report = await strapi.plugin(PLUGIN_ID).service('items').findOrphans();
      ctx.body = { data: report };
    },

    async purgeOrphans(ctx: any) {
      const result = await strapi.plugin(PLUGIN_ID).service('items').purgeOrphans(getActor(ctx));
      ctx.body = { data: result };
    },
  });
};

export default settings;
