import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  installArgs,
  installRetryable,
  isValidRequest,
  legEnv,
  lockstepPackages,
  mixedStrapiVersions,
  newestStable5,
  parseArgs,
  pinAppPackage,
  releaseAgeCutoff,
  releaseAgeProblem,
  seedPassword,
} from '../../src/compat/lib.mjs';

describe('versions', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('5.10.0', '5.9.9')).toBeGreaterThan(0);
    expect(compareVersions('5.47.1', '5.47.1')).toBe(0);
  });

  it('picks the newest stable 5.x and ignores pre-releases and other majors', () => {
    expect(newestStable5(['4.25.0', '5.47.1', '5.61.0', '5.62.0-beta.1', '6.0.0', '5.9.0'])).toBe(
      '5.61.0'
    );
    expect(newestStable5(['4.1.0'])).toBeNull();
  });

  it('accepts only exact versions or latest-5', () => {
    expect(isValidRequest('5.47.1')).toBe(true);
    expect(isValidRequest('latest-5')).toBe(true);
    for (const bad of ['^5.47.1', '5', 'latest', '5.47.1; rm -rf /', undefined]) {
      expect(isValidRequest(bad)).toBe(false);
    }
  });
});

describe('npm install arguments', () => {
  const now = new Date('2026-11-06T12:00:00.000Z');

  it('keeps the 7-day release-age rule for supported legs, from midnight UTC', () => {
    expect(releaseAgeCutoff(now)).toBe('2026-10-30T00:00:00.000Z');
    expect(installArgs({ requested: '5.47.1', now })).toEqual([
      'install',
      '--no-audit',
      '--no-fund',
      '--before=2026-10-30T00:00:00.000Z',
    ]);
  });

  it('gives every run of a day the same cutoff, never less than 7 days ago', () => {
    for (const time of ['00:00:00.000', '00:00:00.001', '17:21:39.691', '23:59:59.999']) {
      const at = new Date(`2026-12-09T${time}Z`);
      const cutoff = releaseAgeCutoff(at);
      expect(cutoff).toBe('2026-12-02T00:00:00.000Z');
      expect(at.getTime() - new Date(cutoff).getTime()).toBeGreaterThanOrEqual(7 * 86_400_000);
    }
  });

  it('moves the cutoff a day earlier for the retry', () => {
    expect(releaseAgeCutoff(now, 1)).toBe('2026-10-29T00:00:00.000Z');
    expect(installArgs({ requested: '5.47.1', now, extraDays: 1 })).toContain(
      '--before=2026-10-29T00:00:00.000Z'
    );
  });

  it('retries only when npm found no version before the cutoff (ETARGET)', () => {
    expect(
      installRetryable(
        'npm error code ETARGET\nnpm error notarget No matching version found for @babel/code-frame@^7.29.17 with a date before 12/2/2026'
      )
    ).toBe(true);
    for (const other of ['npm error code ERESOLVE', 'npm error code E404', '', undefined]) {
      expect(installRetryable(other)).toBe(false);
    }
  });

  it('installs the newest release for the informational latest-5 leg', () => {
    expect(installArgs({ requested: 'latest-5', now })).not.toContainEqual(
      expect.stringMatching(/^--before/)
    );
  });

  it('adds --legacy-peer-deps only when asked', () => {
    expect(installArgs({ requested: '5.47.1', now, legacyPeerDeps: true })).toContain(
      '--legacy-peer-deps'
    );
  });
});

describe('app package', () => {
  const template = {
    name: 'compat-app',
    dependencies: {
      '@strapi/strapi': '5.60.0',
      '@strapi/plugin-users-permissions': '5.60.0',
      react: '^18.0.0',
    },
  };

  it('pins every @strapi/* dependency and adds the plugin tarball', () => {
    const pinned = pinAppPackage(template, {
      strapiVersion: '5.47.1',
      pluginName: '@thinklogicinc/fixture-plugin',
      tarballPath: 'C:\\work\\pack\\plugin.tgz',
    });
    expect(pinned.dependencies).toEqual({
      '@strapi/strapi': '5.47.1',
      '@strapi/plugin-users-permissions': '5.47.1',
      react: '^18.0.0',
      '@thinklogicinc/fixture-plugin': 'file:C:/work/pack/plugin.tgz',
    });
    expect(template.dependencies['@strapi/strapi']).toBe('5.60.0');
  });

  it("pins Strapi's own packages with overrides, so no ^5 peer pulls in a newer admin", () => {
    const strapiDependencies = {
      '@strapi/admin': '5.47.1',
      '@strapi/content-manager': '5.47.1',
      '@strapi/i18n': '5.47.1',
      '@strapi/design-system': '2.0.0',
      lodash: '4.17.21',
    };
    expect(lockstepPackages(strapiDependencies, '5.47.1')).toEqual([
      '@strapi/admin',
      '@strapi/content-manager',
      '@strapi/i18n',
    ]);
    const pinned = pinAppPackage(
      { dependencies: { '@strapi/strapi': '5.60.0' } },
      {
        strapiVersion: '5.47.1',
        pluginName: 'p',
        tarballPath: '/p.tgz',
        strapiDependencies,
      }
    );
    expect(pinned.overrides).toEqual({
      '@strapi/admin': '5.47.1',
      '@strapi/content-manager': '5.47.1',
      '@strapi/i18n': '5.47.1',
    });
    expect(
      pinAppPackage(
        { dependencies: {} },
        { strapiVersion: '5.47.1', pluginName: 'p', tarballPath: '/p.tgz' }
      ).overrides
    ).toBeUndefined();
  });

  it('reports a lockstep package installed at another version', () => {
    expect(
      mixedStrapiVersions(
        { '@strapi/admin': ['5.60.0', '5.64.0'], '@strapi/core': ['5.60.0'] },
        ['@strapi/admin', '@strapi/core', '@strapi/i18n'],
        '5.60.0'
      )
    ).toEqual(['@strapi/admin@5.64.0 is installed beside Strapi 5.60.0']);
  });
});

describe('extra packages', () => {
  it('adds each extra tarball as a file: dependency', () => {
    const pinned = pinAppPackage(
      { dependencies: { '@strapi/strapi': '5.60.0' } },
      {
        strapiVersion: '5.60.0',
        pluginName: '@thinklogicinc/strapi-plugin-job-runs',
        tarballPath: '/w/pack/plugin.tgz',
        extraTarballs: {
          '@thinklogicinc/strapi-provider-job-runs-logs-mongodb': 'C:\\w\\pack-extra\\p.tgz',
        },
      }
    );
    expect(pinned.dependencies['@thinklogicinc/strapi-provider-job-runs-logs-mongodb']).toBe(
      'file:C:/w/pack-extra/p.tgz'
    );
  });
});

describe('leg environment', () => {
  it('uses fresh secrets every time and SQLite by default', () => {
    const a = legEnv({ port: 4000, database: { client: 'sqlite' } });
    const b = legEnv({ port: 4000, database: { client: 'sqlite' } });
    expect(a.ADMIN_JWT_SECRET).not.toBe(b.ADMIN_JWT_SECRET);
    expect(a.APP_KEYS.split(',')).toHaveLength(4);
    expect(a).toMatchObject({ NODE_ENV: 'production', PORT: '4000', DATABASE_CLIENT: 'sqlite' });
    expect(a.STRAPI_TELEMETRY_DISABLED).toBe('true');
  });

  it('points Strapi at Postgres when given a URL', () => {
    const env = legEnv({ port: 4000, database: { client: 'postgres', url: 'postgres://x' } });
    expect(env).toMatchObject({ DATABASE_CLIENT: 'postgres', DATABASE_URL: 'postgres://x' });
    expect(env.DATABASE_FILENAME).toBeUndefined();
  });

  it('passes a MongoDB URI only when one is given', () => {
    expect(
      legEnv({ port: 4000, database: { client: 'sqlite' } }).COMPAT_MONGODB_URI
    ).toBeUndefined();
    expect(
      legEnv({ port: 4000, database: { client: 'sqlite' }, mongodbUri: 'mongodb://m' })
        .COMPAT_MONGODB_URI
    ).toBe('mongodb://m');
  });

  it("generates seed passwords that meet Strapi's rules", () => {
    for (let i = 0; i < 20; i += 1) {
      expect(seedPassword()).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/);
    }
  });
});

describe('arguments', () => {
  it('parses a full command line', () => {
    expect(
      parseArgs([
        'plugins/x',
        '--strapi',
        '5.47.1',
        '--db',
        'postgres',
        '--keep',
        '--e2e',
        '--work-dir',
        '/tmp/w',
      ])
    ).toMatchObject({
      pluginDir: 'plugins/x',
      strapi: '5.47.1',
      db: 'postgres',
      keep: true,
      e2e: true,
      workDir: '/tmp/w',
    });
  });

  it('runs no browser tests unless asked', () => {
    expect(parseArgs(['plugins/x', '--strapi', '5.47.1']).e2e).toBe(false);
    expect(parseArgs(['plugins/x', '--strapi', '5.47.1']).screenshots).toBeUndefined();
    expect(
      parseArgs(['plugins/x', '--strapi', '5.47.1', '--screenshots', 'plugins/x/docs/images'])
        .screenshots
    ).toBe('plugins/x/docs/images');
    expect(parseArgs(['plugins/x', '--strapi', '5.47.1']).secondInstance).toBe(false);
    expect(
      parseArgs(['plugins/x', '--strapi', '5.47.1', '--db', 'postgres', '--second-instance'])
        .secondInstance
    ).toBe(true);
  });

  it('takes workspace packages to install beside the plugin, and MongoDB', () => {
    const options = parseArgs([
      'plugins/x',
      '--strapi',
      '5.60.0',
      '--with-package',
      'packages/job-runs-logs-mongodb',
      '--with-package',
      'packages/other',
      '--mongodb',
    ]);
    expect(options.withPackages).toEqual(['packages/job-runs-logs-mongodb', 'packages/other']);
    expect(options.mongodb).toBe(true);
    expect(parseArgs(['plugins/x', '--strapi', '5.60.0'])).toMatchObject({
      withPackages: [],
      withTarballs: [],
      mongodb: false,
    });
    expect(() => parseArgs(['a', '--strapi', '5.60.0', '--with-package', '../outside'])).toThrow(
      /workspace package folder/
    );
    expect(() => parseArgs(['a', '--strapi', '5.60.0', '--with-package', 'plugins/x'])).toThrow(
      /workspace package folder/
    );
  });

  it('takes packed tarballs to install beside the plugin (the Pack job tested and released)', () => {
    expect(
      parseArgs(['plugins/x', '--strapi', '5.60.0', '--with-tarball', '/a/p-0.9.0.tgz'])
        .withTarballs
    ).toEqual(['/a/p-0.9.0.tgz']);
    expect(() =>
      parseArgs(['plugins/x', '--strapi', '5.60.0', '--with-tarball', 'packages/x'])
    ).toThrow(/packed \.tgz/);
  });

  it('rejects bad input with a clear message', () => {
    expect(() => parseArgs(['plugins/x'])).toThrow(/--strapi/);
    expect(() => parseArgs(['plugins/x', '--strapi', '^5'])).toThrow(/exact version/);
    expect(() => parseArgs(['plugins/x', '--strapi', '5.47.1', '--db', 'mysql'])).toThrow(
      /sqlite or postgres/
    );
    expect(() => parseArgs(['--strapi', '5.47.1'])).toThrow(/plugin folder/);
    expect(() => parseArgs(['a', 'b', '--strapi', '5.47.1'])).toThrow(/exactly one/);
    expect(() => parseArgs(['a', '--strapi', '5.47.1', '--nope'])).toThrow(/unknown option/);
    expect(() => parseArgs(['a', '--strapi'])).toThrow(/needs a value/);
    expect(() => parseArgs(['a', '--strapi', '5.47.1', '--second-instance'])).toThrow(
      /needs --db postgres/
    );
    expect(() => parseArgs(['a', '--strapi', '5.47.1', '--screenshots'])).toThrow(/needs a value/);
    expect(() => parseArgs(['a', '--strapi', 'latest-5', '--screenshots', 'out'])).toThrow(
      /exact Strapi version/
    );
  });
});

describe('release age', () => {
  const now = new Date('2026-11-06T12:00:00.000Z');

  it('allows a version published more than 7 days ago', () => {
    expect(
      releaseAgeProblem({ version: '5.60.0', publishedAt: '2026-10-28T10:16:55.565Z', now })
    ).toBeNull();
  });

  it('explains a version that is too new, and points at latest-5', () => {
    const problem = releaseAgeProblem({
      version: '5.61.0',
      publishedAt: '2026-11-04T13:09:02.711Z',
      now,
    });
    expect(problem).toMatch(/published 2026-11-04 13:09 UTC, too recently/);
    expect(problem).toMatch(/before 2026-10-30 00:00 UTC/);
    expect(problem).toMatch(/latest-5/);
  });

  it('waits for the next midnight with a version just over 7 days old (the same cutoff as npm)', () => {
    // 7 days and 2 hours before `now`, but after this day's cutoff (2026-10-30 00:00 UTC).
    expect(
      releaseAgeProblem({ version: '5.60.1', publishedAt: '2026-10-30T10:00:00.000Z', now })
    ).toMatch(/too recently/);
  });

  it('reports a version that does not exist', () => {
    expect(releaseAgeProblem({ version: '5.99.0', publishedAt: undefined, now })).toMatch(
      /isn't published/
    );
  });
});
