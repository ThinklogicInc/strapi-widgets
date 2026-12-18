/**
 * A MongoDB log store for job-runs (job-runs v0.9.0). Works with MongoDB 7 and later and with
 * Azure Cosmos DB for MongoDB (vCore).
 *
 *   // config/plugins.ts
 *   logStore: {
 *     provider: '@thinklogicinc/strapi-provider-job-runs-logs-mongodb',
 *     providerOptions: { uri: env('JOB_RUNS_MONGODB_URI'), database: 'my_app' },
 *   }
 */
import { createMongoLogStore } from './log-store';
import { type MongoLogStoreOptions, validateOptions } from './options';
import type { LogStore, ProviderDeps } from './types';

export { createMongoLogStore, INDEXES } from './log-store';
export { DEFAULT_COLLECTION, type MongoLogStoreOptions } from './options';
export type * from './types';

/** job-runs calls this once at startup. A rejection stops Strapi, with credentials removed. */
export const init = async (options: MongoLogStoreOptions, deps: ProviderDeps): Promise<LogStore> =>
  createMongoLogStore(validateOptions(options), deps.log);

export default { init };
