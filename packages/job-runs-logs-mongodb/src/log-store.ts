import { type Collection, type Document, MongoClient } from 'mongodb';

import { scrub, secretsOf, type ValidOptions } from './options';
import type { LogEntry, LogLevel, LogSource, LogStore, Page, PluginLogger } from './types';

/** One stored line. `_id` is the driver's own and never leaves this file. */
interface LineDocument {
  runId: string;
  seq: number;
  timestamp: Date;
  level: LogLevel;
  message: string;
  context: Record<string, unknown> | null;
  source: LogSource;
}

const LEVELS: ReadonlySet<string> = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);
const SOURCES: ReadonlySet<string> = new Set<LogSource>(['job', 'host-logger', 'strapi']);
const MAX_RUN_ID = 128;
const MAX_LIMIT = 10_000;
const DELETE_BATCH = 1_000;

/** The two indexes the store needs. `query`, `count` and `deleteByRunIds` use the first. */
export const INDEXES = [
  { name: 'runId_seq', key: { runId: 1, seq: 1 }, unique: true },
  { name: 'timestamp', key: { timestamp: 1 }, unique: false },
] as const;

const invalidCursor = () =>
  Object.assign(new Error('invalid cursor'), { code: 'invalid-cursor' as const });

/** An opaque cursor: the last `seq` of the page, as base64url JSON. */
export const encodeCursor = (seq: number) =>
  Buffer.from(JSON.stringify({ s: seq }), 'utf8').toString('base64url');

export const decodeCursor = (cursor: string | undefined): number | null => {
  if (cursor === undefined) return null;
  if (typeof cursor !== 'string' || cursor.length > 64 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw invalidCursor();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  const seq = (parsed as { s?: unknown } | null)?.s;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    throw invalidCursor();
  }
  return seq;
};

// Typed input only (job-runs spec §13, A03 Injection): job-runs validates everything before it
// calls a store, and these checks make sure no value can ever become a query operator here.
const checkRunId = (runId: unknown): string => {
  if (typeof runId !== 'string' || runId.length === 0 || runId.length > MAX_RUN_ID) {
    throw new TypeError('runId must be a non-empty string');
  }
  return runId;
};

const checkMembers = <T extends string>(
  values: unknown,
  allowed: ReadonlySet<string>,
  what: string
): T[] | undefined => {
  if (values === undefined) return undefined;
  if (!Array.isArray(values) || !values.every((v) => typeof v === 'string' && allowed.has(v))) {
    throw new TypeError(`${what} must be a list of ${[...allowed].join(', ')}`);
  }
  return values as T[];
};

const toDocument = (entry: LogEntry): LineDocument => {
  if (!Number.isSafeInteger(entry.seq) || !(entry.timestamp instanceof Date)) {
    throw new TypeError('a log entry needs an integer seq and a Date timestamp');
  }
  // Only the contract's fields are stored, whatever else the object carries.
  return {
    runId: checkRunId(entry.runId),
    seq: entry.seq,
    timestamp: entry.timestamp,
    level: entry.level,
    message: entry.message,
    context: entry.context ?? null,
    source: entry.source,
  };
};

const toEntry = (doc: Document): LogEntry => ({
  runId: String(doc.runId),
  seq: Number(doc.seq),
  timestamp: doc.timestamp instanceof Date ? doc.timestamp : new Date(doc.timestamp),
  level: doc.level as LogLevel,
  message: String(doc.message ?? ''),
  context: (doc.context as Record<string, unknown> | null | undefined) ?? null,
  source: doc.source as LogSource,
});

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The collection has no indexes yet when it doesn't exist (code 26, NamespaceNotFound). */
const existingIndexes = async (lines: Collection<LineDocument>) => {
  try {
    return await lines.listIndexes().toArray();
  } catch (error) {
    if ((error as { code?: unknown }).code === 26) return [];
    throw error;
  }
};

const sameKey = (a: Document, b: Document) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Creates the indexes that are missing, matched by their keys (an index the operator created
 * under another name counts). A non-unique index on (`runId`, `seq`) stops startup: the store
 * relies on it to reject a line that exists.
 */
const ensureIndexes = async (
  lines: Collection<LineDocument>,
  create: boolean,
  log: PluginLogger
) => {
  const existing = await existingIndexes(lines);
  for (const wanted of INDEXES) {
    const found = existing.find((index) => sameKey(index.key, wanted.key));
    if (found) {
      if (wanted.unique && found.unique !== true) {
        throw new Error(
          `the index on (runId, seq) isn't unique: drop index "${String(found.name)}" and restart`
        );
      }
      continue;
    }
    if (create) {
      await lines.createIndex(wanted.key, { name: wanted.name, unique: wanted.unique });
    } else {
      log.warn(
        `index ${wanted.name} is missing and createIndexes is false: create it (see the README)`
      );
    }
  }
};

/**
 * Connects, checks the indexes and returns the log store. Every error it throws, now or later,
 * has the connection string and password removed.
 */
export const createMongoLogStore = async (
  options: ValidOptions,
  log: PluginLogger
): Promise<LogStore> => {
  const secrets = secretsOf(options);
  const clean = (error: unknown): Error => {
    const code = (error as { code?: unknown } | null)?.code;
    const wrapped = new Error(scrub(errorMessage(error), secrets));
    if (error instanceof Error) wrapped.name = error.name;
    return code === undefined ? wrapped : Object.assign(wrapped, { code });
  };
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw clean(error);
    }
  };

  const client = new MongoClient(options.uri, {
    appName: 'job-runs',
    serverSelectionTimeoutMS: 10_000,
    ...options.clientOptions,
  });
  const db = client.db(options.database);
  const lines = db.collection<LineDocument>(options.collection);

  try {
    await client.connect();
    await ensureIndexes(lines, options.createIndexes, log);
  } catch (error) {
    await client.close().catch(() => {});
    throw clean(error);
  }
  log.info('connected; run logs are stored in MongoDB');

  return {
    capabilities: { scope: 'shared', nativeTtl: false },

    async append(entries) {
      if (entries.length === 0) return;
      const docs = entries.map(toDocument);
      // Ordered: a duplicate (runId, seq) stops the insert and rejects. Lines before it in the
      // batch stay saved (there's no transaction on a standalone server); the README says so.
      await guard(() => lines.insertMany(docs, { ordered: true }));
    },

    async query({ runId, levels, sources, cursor, limit }) {
      const after = decodeCursor(cursor);
      const checkedLevels = checkMembers<LogLevel>(levels, LEVELS, 'levels');
      const checkedSources = checkMembers<LogSource>(sources, SOURCES, 'sources');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        throw new TypeError(`limit must be an integer from 1 to ${MAX_LIMIT}`);
      }
      const filter: Document = { runId: { $eq: checkRunId(runId) } };
      if (checkedLevels) filter.level = { $in: checkedLevels };
      if (checkedSources) filter.source = { $in: checkedSources };
      if (after !== null) filter.seq = { $gt: after };
      const docs = await guard(() =>
        lines
          .find(filter, { projection: { _id: 0 } })
          .sort({ seq: 1 })
          .limit(limit + 1)
          .toArray()
      );
      const items = docs.slice(0, limit).map(toEntry);
      const last = items[items.length - 1];
      const page: Page<LogEntry> = {
        items,
        nextCursor: docs.length > limit && last ? encodeCursor(last.seq) : null,
      };
      return page;
    },

    async count(runId) {
      const filter = { runId: { $eq: checkRunId(runId) } };
      return guard(() => lines.countDocuments(filter));
    },

    async deleteByRunIds(runIds) {
      const checked = runIds.map(checkRunId);
      for (let i = 0; i < checked.length; i += DELETE_BATCH) {
        const batch = checked.slice(i, i + DELETE_BATCH);
        await guard(() => lines.deleteMany({ runId: { $in: batch } }));
      }
    },

    async pruneOlderThan(cutoff) {
      if (!(cutoff instanceof Date) || Number.isNaN(cutoff.getTime())) {
        throw new TypeError('cutoff must be a valid Date');
      }
      const result = await guard(() => lines.deleteMany({ timestamp: { $lt: cutoff } }));
      return result.deletedCount;
    },

    // The server answers and the collection can be read. The settings route adds the timeout.
    async healthCheck() {
      try {
        await db.command({ ping: 1 });
        await lines.findOne({}, { projection: { _id: 1 } });
        return { ok: true };
      } catch (error) {
        return { ok: false, detail: clean(error).message };
      }
    },

    async destroy() {
      await client.close();
    },
  };
};
