import type { Core } from '@strapi/strapi';

import {
  FOLDER_ITEM_UID,
  FOLDER_UID,
  MAX_MAX_DEPTH,
  MIN_MAX_DEPTH,
  PLUGIN_ID,
  STORE_SETTINGS_KEY,
} from '../constants';
import { ValidationError } from '../utils/errors';
import { runTreeChange } from '../utils/tree-change';
import type { ActorContext, ContentTreeSettings } from '../utils/types';
import { assertContentTypeUid } from '../utils/validation';

export interface AvailableContentType {
  uid: string;
  displayName: string;
  draftAndPublish: boolean;
  localized: boolean;
}

const PLUGIN_OWN_UIDS = new Set<string>([FOLDER_UID, FOLDER_ITEM_UID]);

const settings = ({ strapi }: { strapi: Core.Strapi }) => {
  const getStore = () => strapi.store({ type: 'plugin', name: PLUGIN_ID });

  const getConfig = (): ContentTreeSettings => {
    const config = strapi.config.get(`plugin::${PLUGIN_ID}`, {}) as Partial<ContentTreeSettings>;
    return {
      contentTypes: Array.isArray(config.contentTypes) ? [...config.contentTypes] : [],
      maxDepth: typeof config.maxDepth === 'number' ? config.maxDepth : MIN_MAX_DEPTH + 2,
    };
  };

  const isCollectionTypeVisibleInContentManager = (schema: any): boolean =>
    schema?.kind === 'collectionType' &&
    schema?.pluginOptions?.['content-manager']?.visible !== false &&
    !String(schema.uid).startsWith('admin::') &&
    !String(schema.uid).startsWith('strapi::') &&
    !PLUGIN_OWN_UIDS.has(schema.uid);

  return {
    /** Collection types an administrator may enable for the tree. */
    getAvailableContentTypes(): AvailableContentType[] {
      return Object.values(strapi.contentTypes as Record<string, any>)
        .filter(isCollectionTypeVisibleInContentManager)
        .map((schema) => ({
          uid: schema.uid as string,
          displayName: (schema.info?.displayName as string) ?? schema.uid,
          draftAndPublish: schema.options?.draftAndPublish === true,
          localized: schema.pluginOptions?.i18n?.localized === true,
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    },

    /**
     * Validates settings values. Unknown uids are rejected so a typo cannot silently
     * enable nothing; uids of types that were later deleted are dropped on read instead.
     */
    validate(values: Partial<ContentTreeSettings>): ContentTreeSettings {
      const available = new Set(this.getAvailableContentTypes().map((type) => type.uid));
      const contentTypes = Array.isArray(values.contentTypes) ? values.contentTypes : [];
      const uids = Array.from(new Set(contentTypes.map((uid) => assertContentTypeUid(uid))));
      const unknown = uids.filter((uid) => !available.has(uid));
      if (unknown.length > 0) {
        throw new ValidationError(`Unknown or unsupported content types: ${unknown.join(', ')}`);
      }

      const maxDepth = values.maxDepth;
      if (
        !Number.isInteger(maxDepth) ||
        (maxDepth as number) < MIN_MAX_DEPTH ||
        (maxDepth as number) > MAX_MAX_DEPTH
      ) {
        throw new ValidationError(
          `maxDepth must be an integer between ${MIN_MAX_DEPTH} and ${MAX_MAX_DEPTH}`
        );
      }

      return { contentTypes: uids, maxDepth: maxDepth as number };
    },

    /** Seeds the store from the plugin configuration when nothing has been stored yet. */
    async seedFromConfig(): Promise<ContentTreeSettings> {
      const existing = (await getStore().get({ key: STORE_SETTINGS_KEY })) as
        | ContentTreeSettings
        | null
        | undefined;

      if (existing && typeof existing === 'object') {
        strapi.log.debug('[content-tree] settings already present in store, not overwritten');
        return existing;
      }

      const config = getConfig();
      const available = new Set(this.getAvailableContentTypes().map((type) => type.uid));
      const unknown = config.contentTypes.filter((uid) => !available.has(uid));
      if (unknown.length > 0) {
        strapi.log.warn(
          `[content-tree] config.contentTypes contains unknown content types, ignored: ${unknown.join(', ')}`
        );
      }

      const seeded: ContentTreeSettings = {
        contentTypes: config.contentTypes.filter((uid) => available.has(uid)),
        maxDepth: config.maxDepth,
      };
      await getStore().set({ key: STORE_SETTINGS_KEY, value: seeded });
      strapi.log.info(
        `[content-tree] settings seeded from configuration (${seeded.contentTypes.length} content types, maxDepth ${seeded.maxDepth})`
      );
      return seeded;
    },

    async get(): Promise<ContentTreeSettings> {
      const stored = (await getStore().get({ key: STORE_SETTINGS_KEY })) as
        | ContentTreeSettings
        | null
        | undefined;
      const value = stored && typeof stored === 'object' ? stored : await this.seedFromConfig();
      return {
        contentTypes: Array.isArray(value.contentTypes) ? value.contentTypes : [],
        maxDepth: Number.isInteger(value.maxDepth) ? value.maxDepth : getConfig().maxDepth,
      };
    },

    /**
     * Saves validated settings. A depth limit below the deepest existing folder is refused:
     * a setting never moves or deletes folders. Runs as a tree change (utils/tree-change.ts) so a
     * folder cannot be created deeper between the check and the write.
     */
    async set(values: Partial<ContentTreeSettings>, actor: ActorContext = {}) {
      const validated = this.validate(values);
      await runTreeChange(strapi, async () => {
        const deepest: number = await strapi.plugin(PLUGIN_ID).service('folders').getDeepestLevel();
        if (validated.maxDepth < deepest) {
          throw new ValidationError(
            `Some folders are ${deepest} levels deep. Move or delete them before lowering the limit below ${deepest}.`
          );
        }
        await getStore().set({ key: STORE_SETTINGS_KEY, value: validated });
      });
      strapi.log.info(
        `[content-tree] settings updated by user ${actor.userId ?? 'unknown'}: ${validated.contentTypes.length} content types, maxDepth ${validated.maxDepth}`
      );
      return validated;
    },

    /** Enabled uids that still exist in the project, in the stored order. */
    async getEnabledContentTypes(): Promise<AvailableContentType[]> {
      const { contentTypes } = await this.get();
      const available = new Map(this.getAvailableContentTypes().map((type) => [type.uid, type]));
      return contentTypes
        .map((uid) => available.get(uid))
        .filter((type): type is AvailableContentType => Boolean(type));
    },

    async isEnabled(uid: string): Promise<boolean> {
      const enabled = await this.getEnabledContentTypes();
      return enabled.some((type) => type.uid === uid);
    },

    async getMaxDepth(): Promise<number> {
      return (await this.get()).maxDepth;
    },

    /**
     * Attribute used as the "Name" of an entry in the folder list: the plugin configuration's
     * `nameFields[uid]` when it names an existing attribute, otherwise the type's main field from
     * the Content Manager configuration, otherwise undefined (the list then falls back to common
     * fields such as title or name).
     */
    async getNameField(uid: string): Promise<string | undefined> {
      const schema = (strapi.contentTypes as Record<string, any>)[uid];
      if (!schema) {
        return undefined;
      }
      const configured = (strapi.config.get(`plugin::${PLUGIN_ID}`, {}) as any)?.nameFields?.[uid];
      if (typeof configured === 'string' && schema.attributes?.[configured]) {
        return configured;
      }
      try {
        const configuration = await strapi
          .plugin('content-manager')
          .service('content-types')
          .findConfiguration(schema);
        const mainField = configuration?.settings?.mainField;
        return typeof mainField === 'string' && mainField !== 'id' ? mainField : undefined;
      } catch (error) {
        strapi.log.debug(
          `[content-tree] could not read the Content Manager configuration of ${uid}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return undefined;
      }
    },
  };
};

export default settings;
