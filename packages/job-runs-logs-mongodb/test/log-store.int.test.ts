import { randomBytes } from 'node:crypto';

import type { LogStore as KitLogStore } from '@thinklogicinc/job-runs-provider-kit';
import {
  describeLogStoreContract,
  testRunId,
} from '@thinklogicinc/job-runs-provider-kit/conformance';
import { MongoClient } from 'mongodb';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { init } from '../src/index';
import type { LogEntry, LogStore } from '../src/types';

declare module 'vitest' {
  interface ProvidedContext {
    mongoServers: { key: string; uri: string }[];
  }
}

/**
 * The log store against each server the global setup started: MongoDB 7, 8 and 9 and DocumentDB
 * Local (Azure Cosmos DB for MongoDB vCore's engine). Every test gets its own collection.
 */
const servers = inject('mongoServers');
const database = 'job_runs_test';

type Log = { debug: string[]; info: string[]; warn: string[]; error: string[] };
const recorder = () => {
  const seen: Log = { debug: [], info: [], warn: [], error: [] };
  const log = {
    debug: (m: string) => void seen.debug.push(m),
    info: (m: string) => void seen.info.push(m),
    warn: (m: string) => void seen.warn.push(m),
    error: (m: string) => void seen.error.push(m),
  };
  return { seen, log };
};
const freshCollection = () => `logs_${randomBytes(6).toString('hex')}`;
const line = (runId: string, seq: number, overrides: Partial<LogEntry> = {}): LogEntry => ({
  runId,
  seq,
  timestamp: new Date(),
  level: 'info',
  message: `line ${seq}`,
  context: null,
  source: 'job',
  ...overrides,
});

describe.skipIf(servers.length === 0).each(servers)('MongoDB log store on $key', ({ uri }) => {
  let admin: MongoClient;
  beforeAll(async () => {
    admin = await new MongoClient(uri).connect();
  });
  afterAll(async () => {
    await admin.db(database).dropDatabase();
    await admin.close();
  });

  // The kit's suite, as every log store must pass it (ADR-0009). The local types must satisfy the
  // kit's: this assignment is the compile-time check.
  describeLogStoreContract({ describe, it, beforeEach, afterEach }, async () => {
    const collection = freshCollection();
    const store: KitLogStore = await init({ uri, database, collection }, { log: recorder().log });
    return {
      store,
      cleanup: async () => {
        await store.destroy?.();
        await admin
          .db(database)
          .collection(collection)
          .drop()
          .catch(() => {});
      },
    };
  });

  describe('beyond the contract', () => {
    let store: LogStore;
    let collection: string;
    let seen: Log;
    beforeEach(async () => {
      collection = freshCollection();
      const r = recorder();
      seen = r.seen;
      store = await init({ uri, database, collection }, { log: r.log });
    });
    afterEach(async () => {
      await store.destroy?.();
      await admin
        .db(database)
        .collection(collection)
        .drop()
        .catch(() => {});
    });

    it('creates its two indexes, the first unique', async () => {
      const indexes = await admin.db(database).collection(collection).listIndexes().toArray();
      const byName = Object.fromEntries(indexes.map((index) => [index.name, index]));
      expect(byName.runId_seq?.key).toEqual({ runId: 1, seq: 1 });
      expect(byName.runId_seq?.unique).toBe(true);
      expect(byName.timestamp?.key).toEqual({ timestamp: 1 });
    });

    it('starts again on a collection whose indexes exist (any name)', async () => {
      const again = await init({ uri, database, collection }, { log: recorder().log });
      await again.destroy?.();
      const other = freshCollection();
      await admin
        .db(database)
        .collection(other)
        .createIndex({ runId: 1, seq: 1 }, { unique: true, name: 'mine' });
      const named = await init({ uri, database, collection: other }, { log: recorder().log });
      await named.destroy?.();
      const names = (await admin.db(database).collection(other).listIndexes().toArray()).map(
        (index) => index.name
      );
      expect(names.sort()).toEqual(['_id_', 'mine', 'timestamp']);
      await admin.db(database).collection(other).drop();
    });

    it('refuses to start on a non-unique (runId, seq) index', async () => {
      const other = freshCollection();
      await admin.db(database).collection(other).createIndex({ runId: 1, seq: 1 });
      await expect(
        init({ uri, database, collection: other }, { log: recorder().log })
      ).rejects.toThrow(/isn't unique/);
      await admin.db(database).collection(other).drop();
    });

    it('with createIndexes false, only warns about missing indexes', async () => {
      const other = freshCollection();
      const r = recorder();
      const bare = await init(
        { uri, database, collection: other, createIndexes: false },
        { log: r.log }
      );
      await bare.destroy?.();
      expect(r.seen.warn.join('\n')).toMatch(/runId_seq is missing/);
      const indexes = await admin
        .db(database)
        .collection(other)
        .listIndexes()
        .toArray()
        .catch(() => []);
      expect(indexes.filter((index) => index.name !== '_id_')).toEqual([]);
    });

    it('never logs the connection string', () => {
      const all = Object.values(seen).flat().join('\n');
      expect(all).toMatch(/connected/);
      expect(all).not.toContain(uri);
      expect(all).not.toMatch(/mongodb:\/\//);
    });

    it('reports health', async () => {
      expect(await store.healthCheck?.()).toEqual({ ok: true });
    });

    it('treats operator-like values as plain values (spec §13, A03)', async () => {
      const runId = testRunId();
      await store.append([line(runId, 1)]);
      const asOperator = { $ne: null } as unknown as string;
      await expect(store.query({ runId: asOperator, limit: 10 })).rejects.toThrow(TypeError);
      await expect(store.count?.(asOperator)).rejects.toThrow(TypeError);
      await expect(store.deleteByRunIds([asOperator])).rejects.toThrow(TypeError);
      await expect(
        store.query({ runId, levels: [{ $exists: true }] as never, limit: 10 })
      ).rejects.toThrow(TypeError);
      expect(await store.count?.(runId)).toBe(1);
    });

    it('stores context keys with "." and "$" as they are', async () => {
      const runId = testRunId();
      const context = { 'a.b': 1, $x: 2, nested: { 'c.d': [1, { $y: true }] } };
      await store.append([line(runId, 1, { context })]);
      const [saved] = (await store.query({ runId, limit: 1 })).items;
      expect(saved?.context).toEqual(context);
    });

    it('keeps the lines before a duplicate in the same batch (no transaction; README)', async () => {
      const runId = testRunId();
      await store.append([line(runId, 2)]);
      await expect(
        store.append([line(runId, 1), line(runId, 2), line(runId, 3)])
      ).rejects.toThrow();
      const seqs = (await store.query({ runId, limit: 10 })).items.map((l) => l.seq);
      expect(seqs).toEqual([1, 2]);
    });

    it('rejects with the duplicate key code and without credentials', async () => {
      const runId = testRunId();
      await store.append([line(runId, 1)]);
      const error = await store.append([line(runId, 1)]).catch((e: unknown) => e);
      expect((error as { code?: unknown }).code).toBe(11000);
      expect(String((error as Error).message)).not.toContain(uri);
    });

    it('deletes runs in batches larger than one delete', async () => {
      const runIds = Array.from({ length: 1_200 }, () => testRunId());
      await store.append(runIds.slice(0, 3).map((runId) => line(runId, 1)));
      await store.deleteByRunIds(runIds);
      expect(await admin.db(database).collection(collection).countDocuments()).toBe(0);
    });
  });

  describe('failures', () => {
    it('fails to start without the password in the message', async () => {
      const wrong = uri.replace(/:([^:@/]+)@/, ':wrong-password-123@');
      const error = await init(
        { uri: wrong, database, clientOptions: { serverSelectionTimeoutMS: 5_000 } },
        { log: recorder().log }
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain('wrong-password-123');
      expect((error as Error).message).not.toContain(wrong);
    });
  });
});

it.runIf(servers.length === 0)('skips the MongoDB tests without Docker', () => {});
