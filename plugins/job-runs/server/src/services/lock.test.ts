import { join } from 'node:path';

import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import config from '../config';
import type { JobDefinition } from '../jobs/types';
import { createNoneLock } from '../providers/none';
import createLock, { autoLockProvider } from './lock';

const fixtures = join(__dirname, '..', 'providers', '__fixtures__');

const setup = (lock: Record<string, unknown>, client = 'sqlite') => {
  const settings: Record<string, unknown> = { ...config.default, lock };
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const strapi = {
    log,
    dirs: { app: { root: fixtures } },
    db: { dialect: { client } },
    plugin: () => ({ config: (key: string) => settings[key] }),
  } as unknown as Core.Strapi;
  return { service: createLock({ strapi }), log };
};

const job = (name: string, singleton = true) =>
  ({ name, singleton, run: async () => {} }) as JobDefinition;

const warnings = (log: { warn: ReturnType<typeof vi.fn> }) =>
  log.warn.mock.calls.map(([message]) => String(message));

describe('lock service (spec §7)', () => {
  it('auto picks postgres-advisory on Postgres, otherwise none', () => {
    expect(autoLockProvider('postgres')).toBe('postgres-advisory');
    expect(autoLockProvider('sqlite')).toBe('none');
    expect(autoLockProvider('mysql')).toBe('none');
  });

  it('resolves auto to none on SQLite', async () => {
    const { service } = setup({ provider: 'auto' });
    expect(service.ready()).toBe(false);
    expect(() => service.provider()).toThrow('used before bootstrap finished');
    await service.init();
    expect(service.ready()).toBe(true);
    expect(service.name()).toBe('none');
    expect(service.provider().capabilities.releasedOnCrash).toBe(true);
  });

  it('refuses postgres-advisory on a database that is not Postgres', async () => {
    const { service } = setup({ provider: 'postgres-advisory' }, 'sqlite');
    await expect(service.init()).rejects.toThrow(
      'config.lock.provider "postgres-advisory" needs Postgres, but the database is sqlite'
    );
  });

  it('loads a lock provider package, passing its options, and destroys it', async () => {
    const { service } = setup({
      provider: join(fixtures, 'good-lock.cjs'),
      providerOptions: { url: 'redis://x' },
    });
    await service.init();
    const provider = service.provider() as unknown as { options: unknown; destroyed: boolean };
    expect(provider.options).toEqual({ url: 'redis://x' });
    await service.destroy();
    expect(provider.destroyed).toBe(true);
    expect(service.ready()).toBe(false);
  });

  it('stops startup when a package is not a lock provider', async () => {
    const { service } = setup({ provider: join(fixtures, 'good-provider.cjs') });
    await expect(service.init()).rejects.toThrow("isn't a valid lock (missing tryAcquire)");
  });

  it('warns once when singleton jobs use the none lock', async () => {
    const { service, log } = setup({ provider: 'none' });
    await service.init();
    await service.checkJobs([job('plain', false)]);
    expect(log.warn).not.toHaveBeenCalled();
    await service.checkJobs([job('nightly'), job('plain', false)]);
    await service.checkJobs([job('nightly'), job('weekly')], job('weekly'));
    expect(warnings(log)).toEqual([
      expect.stringContaining('singleton jobs (nightly) use the none lock'),
    ]);
  });

  it('warns about lock keys that collide, naming the jobs', async () => {
    const { service, log } = setup({ provider: join(fixtures, 'good-lock.cjs') });
    await service.init();
    await service.checkJobs([job('a-job'), job('b-job'), job('plain', false)]);
    expect(warnings(log)).toEqual([expect.stringContaining('share one lock in the')]);
    expect(warnings(log)[0]).toContain(': a-job, b-job.');
  });

  it('on a late registration, only reports groups that include the new job', async () => {
    const { service, log } = setup({ provider: join(fixtures, 'good-lock.cjs') });
    await service.init();
    // The fixture always reports the first two keys; c-job isn't among them.
    await service.checkJobs([job('a-job'), job('b-job'), job('c-job')], job('c-job'));
    expect(log.warn).not.toHaveBeenCalled();
    // A late non-singleton job is never checked.
    await service.checkJobs([job('a-job'), job('b-job'), job('d-job', false)], job('d-job', false));
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('logs, never throws, when the collision check fails', async () => {
    const { service, log } = setup({ provider: join(fixtures, 'good-lock.cjs') });
    await service.init();
    const provider = service.provider() as { keyCollisions?: unknown };
    provider.keyCollisions = async () => {
      throw new Error('database is down');
    };
    await expect(service.checkJobs([job('a-job'), job('b-job')])).resolves.toBeUndefined();
    expect(warnings(log)).toEqual([
      "[job-runs] couldn't check lock keys for collisions: Error: database is down",
    ]);
  });

  describe('counting held locks (UI-043)', () => {
    const TTL = { ttlMs: 1000 };

    /** A provider whose handles can be lost on demand, or which refuses every key. */
    const controllable = (service: ReturnType<typeof setup>['service'], refuse = false) => {
      const controllers: AbortController[] = [];
      const raw = service.provider() as { tryAcquire: unknown };
      raw.tryAcquire = async () => {
        if (refuse) return null;
        const controller = new AbortController();
        controllers.push(controller);
        return { lost: controller.signal, release: vi.fn(async () => {}) };
      };
      return controllers;
    };

    it('refuses before init', async () => {
      const { service } = setup({ provider: 'none' });
      await expect(service.tryAcquire('job-runs:a', TTL)).rejects.toThrow(
        'used before bootstrap finished'
      );
      expect(service.held()).toBe(0);
    });

    it('counts a handle until it is released, once however often release is called', async () => {
      const { service } = setup({ provider: 'none' });
      await service.init();
      const a = await service.tryAcquire('job-runs:a', TTL);
      const b = await service.tryAcquire('job-runs:b', TTL);
      expect(service.held()).toBe(2);
      await a?.release();
      await a?.release();
      expect(service.held()).toBe(1);
      await b?.release();
      expect(service.held()).toBe(0);
    });

    it('stops counting a handle when its lock is lost, and still passes release through', async () => {
      const { service } = setup({ provider: 'none' });
      await service.init();
      const controllers = controllable(service);
      const handle = await service.tryAcquire('job-runs:a', TTL);
      expect(service.held()).toBe(1);
      controllers[0]?.abort(new Error('connection failed'));
      expect(handle?.lost.aborted).toBe(true);
      expect(service.held()).toBe(0);
      await handle?.release(); // the runner still releases after lost; the count stays right
      expect(service.held()).toBe(0);
    });

    it("doesn't count a refused key or a handle that was already lost", async () => {
      const { service } = setup({ provider: 'none' });
      await service.init();
      controllable(service, true);
      expect(await service.tryAcquire('job-runs:a', TTL)).toBeNull();
      expect(service.held()).toBe(0);

      const raw = service.provider() as { tryAcquire: unknown };
      raw.tryAcquire = async () => ({ lost: AbortSignal.abort(), release: async () => {} });
      await service.tryAcquire('job-runs:b', TTL);
      expect(service.held()).toBe(0);
    });

    it('lets an acquire error through and counts nothing', async () => {
      const { service } = setup({ provider: 'none' });
      await service.init();
      const raw = service.provider() as { tryAcquire: unknown };
      raw.tryAcquire = async () => {
        throw new Error('database is down');
      };
      await expect(service.tryAcquire('job-runs:a', TTL)).rejects.toThrow('database is down');
      expect(service.held()).toBe(0);
    });

    it('resets the count on destroy', async () => {
      const { service } = setup({ provider: 'none' });
      await service.init();
      await service.tryAcquire('job-runs:a', TTL);
      await service.destroy();
      expect(service.held()).toBe(0);
    });
  });

  it('does nothing before init', async () => {
    const { service, log } = setup({ provider: 'none' });
    await service.checkJobs([job('nightly')]);
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('the none lock', () => {
  it('always acquires, and its handle never reports a lost lock', async () => {
    const lock = createNoneLock();
    const first = await lock.tryAcquire('job-runs:a', { ttlMs: 1000 });
    const second = await lock.tryAcquire('job-runs:a', { ttlMs: 1000 });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    await first?.release();
    await first?.release();
    expect(first?.lost.aborted).toBe(false);
  });
});
