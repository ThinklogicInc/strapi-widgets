import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveProvider } from './resolve';

const fixtures = join(__dirname, '__fixtures__');
const log = { debug() {}, info() {}, warn() {}, error() {} };
const strapi = { dirs: { app: { root: fixtures } }, log } as unknown as Parameters<
  typeof resolveProvider
>[0];

describe('provider resolution (spec §3.1)', () => {
  it('uses a built-in provider by name', async () => {
    const builtIn = { capabilities: {}, append() {}, query() {}, deleteByRunIds() {} };
    await expect(
      resolveProvider(strapi, 'logStore', { provider: 'strapi-db' }, { 'strapi-db': () => builtIn })
    ).resolves.toBe(builtIn);
  });

  it('loads any other name as a package from the app root and calls init(options, deps)', async () => {
    const store = (await resolveProvider(
      strapi,
      'logStore',
      { provider: join(fixtures, 'good-provider.cjs'), providerOptions: { region: 'eu' } },
      {}
    )) as unknown as { options: unknown; hasLog: boolean };
    expect(store.options).toEqual({ region: 'eu' });
    expect(store.hasLog).toBe(true);
  });

  it('stops startup with a clear error when the package is missing', async () => {
    await expect(
      resolveProvider(strapi, 'runStore', { provider: '@acme/not-installed' }, {})
    ).rejects.toThrow('job-runs: can\'t load the runStore provider "@acme/not-installed"');
  });

  it('stops startup when init() throws, without echoing the options', async () => {
    const error = await resolveProvider(
      strapi,
      'logStore',
      { provider: join(fixtures, 'failing-provider.cjs'), providerOptions: { token: 'secret-1' } },
      {}
    ).catch((e: unknown) => e);
    expect(String(error)).toContain('failed to start: cannot connect');
    expect(String(error)).not.toContain('secret-1');
  });

  it('stops startup when the provider returns something that is not a store', async () => {
    await expect(
      resolveProvider(strapi, 'logStore', { provider: join(fixtures, 'not-a-store.cjs') }, {})
    ).rejects.toThrow("isn't a valid logStore (missing append, query, deleteByRunIds)");
  });
});
