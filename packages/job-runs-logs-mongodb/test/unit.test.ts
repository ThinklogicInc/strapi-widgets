import type * as Kit from '@thinklogicinc/job-runs-provider-kit';
import { describe, expect, expectTypeOf, it } from 'vitest';

import provider, { init } from '../src/index';
import { decodeCursor, encodeCursor } from '../src/log-store';
import { DEFAULT_COLLECTION, scrub, secretsOf, validateOptions } from '../src/options';
import type * as Local from '../src/types';

const uri = 'mongodb://app:s3cr%40t-pass@db.example.test:27017/?authSource=admin';

describe('the types this package publishes', () => {
  it('match the provider kit (job-runs spec §3.3, §3.4)', () => {
    expectTypeOf<Local.LogStore>().toExtend<Kit.LogStore>();
    expectTypeOf<Kit.LogStore>().toExtend<Local.LogStore>();
    expectTypeOf<Local.LogEntry>().toEqualTypeOf<Kit.LogEntry>();
    expectTypeOf<Local.LogQuery>().toEqualTypeOf<Kit.LogQuery>();
    expectTypeOf<Kit.ProviderDeps>().toExtend<Local.ProviderDeps>();
  });

  it('exports init as the default export too, as job-runs loads it', () => {
    expect(provider.init).toBe(init);
  });
});

describe('validateOptions', () => {
  it('accepts the minimum and fills in the defaults', () => {
    expect(validateOptions({ uri, database: 'my_app' })).toEqual({
      uri,
      database: 'my_app',
      collection: DEFAULT_COLLECTION,
      createIndexes: true,
      clientOptions: {},
    });
  });

  it('accepts mongodb+srv and every option', () => {
    const options = validateOptions({
      uri: 'mongodb+srv://u:p@cluster.example.test/',
      database: 'app-logs',
      collection: 'logs.job_runs',
      createIndexes: false,
      clientOptions: { maxPoolSize: 5 },
    });
    expect(options.collection).toBe('logs.job_runs');
    expect(options.createIndexes).toBe(false);
  });

  it.each([
    ['no object', 'x', /expected an object/],
    ['an unknown option', { uri, database: 'a', url: 'x' }, /unknown option\(s\) url/],
    ['no uri', { database: 'a' }, /uri must be/],
    ['another scheme', { uri: 'postgres://u:p@h/db', database: 'a' }, /uri must be/],
    ['no database', { uri }, /database must be/],
    ['a database with "/"', { uri, database: 'a/b' }, /database must be/],
    ['a database name too long', { uri, database: 'a'.repeat(64) }, /database must be/],
    ['a collection with "$"', { uri, database: 'a', collection: 'a$b' }, /collection must/],
    ['a system collection', { uri, database: 'a', collection: 'system.users' }, /collection must/],
    ['createIndexes as a string', { uri, database: 'a', createIndexes: 'no' }, /createIndexes/],
    ['clientOptions as a string', { uri, database: 'a', clientOptions: 'x' }, /clientOptions/],
  ])('rejects %s', (_, options, message) => {
    expect(() => validateOptions(options)).toThrow(message);
  });

  it('never puts an option value in its message', () => {
    const secret = 'mongodb://admin:top-secret-pw@h/';
    let message = '';
    try {
      validateOptions({ uri: secret, database: 'top-secret-db/' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/database must be/);
    expect(message).not.toMatch(/top-secret/);
  });
});

describe('scrub', () => {
  const secrets = secretsOf({ uri, clientOptions: { auth: { password: 'other-pw' } } });

  it('removes the URI, the password (encoded and decoded) and an auth password', () => {
    const message = `failed ${uri}; pw s3cr%40t-pass or s3cr@t-pass; auth other-pw`;
    const clean = scrub(message, secrets);
    expect(clean).not.toMatch(/s3cr|other-pw/);
    expect(clean).toBe('failed ***; pw *** or ***; auth ***');
  });

  it('removes the credentials of any connection string, even an unknown one', () => {
    expect(scrub('cannot reach mongodb+srv://x:y@host/db', [])).toBe(
      'cannot reach mongodb+srv://***@host/db'
    );
  });

  it('has nothing to remove from a URI without credentials', () => {
    expect(secretsOf({ uri: 'mongodb://localhost:27017/', clientOptions: {} })).toEqual([
      'mongodb://localhost:27017/',
    ]);
  });
});

describe('cursors', () => {
  it('round-trip', () => {
    expect(decodeCursor(encodeCursor(42))).toBe(42);
    expect(decodeCursor(undefined)).toBeNull();
  });

  it.each([
    'not-a-cursor!!',
    '',
    Buffer.from('{"s":-1}').toString('base64url'),
    Buffer.from('{"s":1.5}').toString('base64url'),
    Buffer.from('{"s":{"$gt":0}}').toString('base64url'),
    Buffer.from('null').toString('base64url'),
    Buffer.from('{').toString('base64url'),
    'a'.repeat(65),
  ])('reject %j with code invalid-cursor', (cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(expect.objectContaining({ code: 'invalid-cursor' }));
  });
});

describe('init', () => {
  it('rejects invalid options before connecting', async () => {
    const log = { debug() {}, info() {}, warn() {}, error() {} };
    await expect(init({ uri: 'nope', database: 'a' }, { log })).rejects.toThrow(/uri must be/);
  });
});
