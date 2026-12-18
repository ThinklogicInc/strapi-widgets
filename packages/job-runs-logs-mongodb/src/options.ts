import type { MongoClientOptions } from 'mongodb';

/** `providerOptions` of `logStore: { provider: "@thinklogicinc/strapi-provider-job-runs-logs-mongodb" }`. */
export interface MongoLogStoreOptions {
  /**
   * The connection string, `mongodb://…` or `mongodb+srv://…`. It holds credentials: read it from
   * an environment variable. It's never logged, and it's removed from error messages.
   */
  uri: string;
  /** The database the log collection is in. */
  database: string;
  /** The collection the lines are stored in. Default `job_runs_log_entries`. */
  collection?: string;
  /**
   * Create the two indexes at startup when they're missing (default `true`). Set `false` when the
   * app's database user can't create indexes, and create them yourself (see the README).
   */
  createIndexes?: boolean;
  /**
   * Passed to the driver's `MongoClient` (TLS files, pool size, timeouts…). Settings in `uri`
   * apply too. Credentials go in `uri` or in `auth` here; both are kept out of messages.
   */
  clientOptions?: MongoClientOptions;
}

export interface ValidOptions {
  uri: string;
  database: string;
  collection: string;
  createIndexes: boolean;
  clientOptions: MongoClientOptions;
}

export const DEFAULT_COLLECTION = 'job_runs_log_entries';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

// MongoDB's own rules, kept a little stricter so a name never needs quoting anywhere.
const DATABASE_NAME = /^[A-Za-z0-9_-]{1,63}$/;
const COLLECTION_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,119}$/;
const KNOWN_KEYS = new Set(['uri', 'database', 'collection', 'createIndexes', 'clientOptions']);

/**
 * Checks `providerOptions`. Messages name the option, never its value: job-runs prints them at
 * startup, and the connection string holds credentials.
 */
export const validateOptions = (options: unknown): ValidOptions => {
  const fail = (message: string): never => {
    throw new Error(`invalid providerOptions: ${message}`);
  };
  if (!isPlainObject(options)) {
    return fail('expected an object like { uri, database }');
  }
  const unknown = Object.keys(options).filter((key) => !KNOWN_KEYS.has(key));
  if (unknown.length > 0) {
    fail(`unknown option(s) ${unknown.join(', ')}`);
  }
  const { uri, database, collection, createIndexes, clientOptions } = options;
  if (typeof uri !== 'string' || !/^mongodb(\+srv)?:\/\/\S+$/.test(uri)) {
    fail('uri must be a mongodb:// or mongodb+srv:// connection string');
  }
  if (typeof database !== 'string' || !DATABASE_NAME.test(database)) {
    fail('database must be 1 to 63 letters, digits, "_" or "-"');
  }
  if (
    collection !== undefined &&
    (typeof collection !== 'string' ||
      !COLLECTION_NAME.test(collection) ||
      collection.startsWith('system.'))
  ) {
    fail(
      'collection must start with a letter or "_", use letters, digits, "_", "-" or ".", and not start with "system."'
    );
  }
  if (createIndexes !== undefined && typeof createIndexes !== 'boolean') {
    fail('createIndexes must be true or false');
  }
  if (clientOptions !== undefined && !isPlainObject(clientOptions)) {
    fail('clientOptions must be an object');
  }
  return {
    uri: uri as string,
    database: database as string,
    collection: (collection as string | undefined) ?? DEFAULT_COLLECTION,
    createIndexes: (createIndexes as boolean | undefined) ?? true,
    clientOptions: (clientOptions as MongoClientOptions | undefined) ?? {},
  };
};

const tryDecode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** The strings that must never appear in a message: the URI, and its password in both forms. */
export const secretsOf = (options: Pick<ValidOptions, 'uri' | 'clientOptions'>): string[] => {
  const secrets = new Set<string>([options.uri]);
  const userInfo = /^mongodb(?:\+srv)?:\/\/([^@/]*)@/.exec(options.uri)?.[1];
  const colon = userInfo?.indexOf(':') ?? -1;
  if (userInfo && colon >= 0) {
    const password = userInfo.slice(colon + 1);
    secrets.add(password);
    secrets.add(tryDecode(password));
  }
  const authPassword = options.clientOptions.auth?.password;
  if (typeof authPassword === 'string') {
    secrets.add(authPassword);
  }
  return [...secrets].filter((secret) => secret.length > 0).sort((a, b) => b.length - a.length);
};

/**
 * Removes credentials from a message: each known secret (longest first, so the whole URI goes
 * before its password), then the `user:password@` part of any other connection string. Used for
 * every error this package throws or reports.
 */
export const scrub = (message: string, secrets: string[]): string => {
  let clean = message;
  for (const secret of secrets) {
    clean = clean.split(secret).join('***');
  }
  return clean.replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]*@/g, '$1***@');
};
