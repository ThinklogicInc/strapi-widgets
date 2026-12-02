import { DEFAULT_MAX_DEPTH, MAX_MAX_DEPTH, MIN_MAX_DEPTH } from '../constants';

export interface ContentTreePluginConfig {
  /** Content type uids that participate in the tree, e.g. `api::page.page`. Seeds the store on first boot. */
  contentTypes: string[];
  /** Maximum folder depth (root-level folders are depth 1). Seeds the store on first boot. */
  maxDepth: number;
  /**
   * Attribute shown in the "Name" column of the folder list, per content type uid. Defaults to
   * the type's main field from the Content Manager's "Configure the view".
   */
  nameFields?: Record<string, string>;
}

const config = {
  default: {
    contentTypes: [] as string[],
    maxDepth: DEFAULT_MAX_DEPTH,
    nameFields: {} as Record<string, string>,
  },

  validator(value: Partial<ContentTreePluginConfig> = {}) {
    if (value.nameFields !== undefined) {
      const entries = Object.entries(value.nameFields ?? {});
      if (
        typeof value.nameFields !== 'object' ||
        Array.isArray(value.nameFields) ||
        entries.some(
          ([uid, field]) => typeof uid !== 'string' || typeof field !== 'string' || !field
        )
      ) {
        throw new Error(
          '[content-tree] config.nameFields must map content type uids to attribute names'
        );
      }
    }

    if (value.contentTypes !== undefined) {
      if (
        !Array.isArray(value.contentTypes) ||
        value.contentTypes.some((uid) => typeof uid !== 'string' || uid.trim() === '')
      ) {
        throw new Error('[content-tree] config.contentTypes must be an array of content type uids');
      }
    }

    if (value.maxDepth !== undefined) {
      if (
        !Number.isInteger(value.maxDepth) ||
        value.maxDepth < MIN_MAX_DEPTH ||
        value.maxDepth > MAX_MAX_DEPTH
      ) {
        throw new Error(
          `[content-tree] config.maxDepth must be an integer between ${MIN_MAX_DEPTH} and ${MAX_MAX_DEPTH}`
        );
      }
    }
  },
};

export default config;
