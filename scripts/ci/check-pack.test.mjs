import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attwArgs,
  manifestProblems,
  packKind,
  packProblems,
  publicProblems,
} from './check-pack.mjs';

const good = [
  'package.json',
  'README.md',
  'LICENSE',
  'dist/server/index.js',
  'dist/admin/index.mjs',
];

test('accepts the allowlisted files, with or without a changelog', () => {
  assert.deepEqual(packProblems(good), []);
  assert.deepEqual(packProblems([...good, 'CHANGELOG.md']), []);
});

test('rejects anything outside the allowlist', () => {
  assert.deepEqual(packProblems([...good, 'server/src/index.ts', '.env']), [
    'not allowed: server/src/index.ts',
    'not allowed: .env',
  ]);
});

test('requires the README, the licence and both bundles', () => {
  assert.deepEqual(packProblems(['package.json', 'dist/server/index.js']), [
    'missing: README.md',
    'missing: LICENSE',
    'missing: dist/admin/',
  ]);
});

test('a provider needs its entry point and types instead of the two bundles', () => {
  const provider = ['package.json', 'README.md', 'LICENSE', 'dist/index.js', 'dist/index.d.ts'];
  assert.deepEqual(packProblems([...provider, 'dist/store.js', 'CHANGELOG.md'], 'provider'), []);
  assert.deepEqual(
    packProblems(['package.json', 'README.md', 'LICENSE', 'dist/index.js'], 'provider'),
    ['missing: dist/index.d.ts']
  );
  assert.deepEqual(packProblems([...provider, 'src/index.ts'], 'provider'), [
    'not allowed: src/index.ts',
  ]);
  // A plugin's layout is not a provider's, and the reverse.
  assert.deepEqual(packProblems(good, 'provider'), [
    'missing: dist/index.js',
    'missing: dist/index.d.ts',
  ]);
  assert.deepEqual(packProblems(provider), ['missing: dist/server/', 'missing: dist/admin/']);
  // A provider kit has a provider's layout.
  assert.deepEqual(packProblems([...provider, 'dist/conformance/index.js'], 'kit'), []);
  assert.deepEqual(packProblems(good, 'kit'), [
    'missing: dist/index.js',
    'missing: dist/index.d.ts',
  ]);
});

test('the kind comes from the packed name: our providers and kits, otherwise a plugin', () => {
  assert.equal(
    packKind({ name: '@thinklogicinc/strapi-provider-job-runs-logs-mongodb' }),
    'provider'
  );
  assert.equal(packKind({ name: '@thinklogicinc/strapi-plugin-job-runs' }), 'plugin');
  assert.equal(packKind({ name: 'strapi-provider-elsewhere' }), 'plugin');
  assert.equal(packKind({ name: '@thinklogicinc/job-runs-provider-kit' }), 'kit');
  assert.equal(packKind({ name: '@other/job-runs-provider-kit' }), 'plugin');
  assert.equal(packKind({ name: '@thinklogicinc/job-runs-provider-kit-extra' }), 'plugin');
  assert.equal(packKind(null), 'plugin');
});

test('a packed package.json may not keep workspace: or catalog: ranges', () => {
  assert.deepEqual(
    manifestProblems({
      peerDependencies: { '@strapi/strapi': '>=5.47.1 <6' },
      devDependencies: { typescript: 'catalog:', '@x/kit': 'workspace:*', vitest: '4.1.0' },
    }),
    [
      'devDependencies.typescript is "catalog:" (pnpm only; npm can\'t install it)',
      'devDependencies.@x/kit is "workspace:*" (pnpm only; npm can\'t install it)',
    ]
  );
  assert.deepEqual(manifestProblems({ name: 'x' }), []);
});

test('a public tarball may not carry private README sections, the feed or internal links', () => {
  // The README of content-tree 1.0.0-rc.2 as the feed packed it (2026-12-02), shortened. The
  // hosts are assembled so this file, which the mirror exports, doesn't contain them itself.
  const azure = ['dev', 'azure', 'com'].join('.');
  const feedReadme = [
    '## Installation',
    '<!-- mirror:private -->',
    'Before 1.0, the plugin is available from a private feed only:',
    `@thinklogicinc:registry=https://pkgs.${azure}/thinklogicinc/Thinklogic/_packaging/x/npm/registry/`,
    '<!-- /mirror:private -->',
    '<!-- mirror:public',
    '-->',
    `See https://${azure}/thinklogicinc/Thinklogic/_git/strapi-widgets`,
  ].join('\n');
  assert.deepEqual(publicProblems([{ name: 'README.md', text: feedReadme }]), [
    'README.md:2: an unresolved mirror marker (pack the exported tree)',
    'README.md:3: mentions the private feed',
    'README.md:4: the private feed',
    'README.md:5: an unresolved mirror marker (pack the exported tree)',
    'README.md:6: an unresolved mirror marker (pack the exported tree)',
    'README.md:8: a link to the private Azure DevOps organisation',
  ]);
});

test('a public README, changelog and manifest pass', () => {
  assert.deepEqual(
    publicProblems([
      {
        name: 'README.md',
        text: '## Installation\n\n```bash\nnpm install x\n```\n<!-- a comment -->',
      },
      { name: 'CHANGELOG.md', text: '## 1.0.0\n\n- First public release.' },
      {
        name: 'package.json',
        text: '{"repository":"https://github.com/ThinklogicInc/strapi-widgets"}',
      },
    ]),
    []
  );
});

test('attw runs offline on the strict profile by default', () => {
  const { problems, args } = attwArgs();
  assert.deepEqual(problems, []);
  assert.deepEqual(args, [
    '--no-definitely-typed',
    '--no-emoji',
    '--no-color',
    '--format',
    'table-flipped',
    '--profile',
    'strict',
  ]);
});

test('an ignored attw rule or a narrower profile needs a reason', () => {
  const ok = attwArgs({
    ignoreRules: { 'false-cjs': 'Strapi loads plugins with require.' },
    profile: 'node16',
    profileReason: 'Known gap, on the backlog.',
  });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.args.slice(-4), ['--profile', 'node16', '--ignore-rules', 'false-cjs']);

  assert.deepEqual(
    attwArgs({
      ignoreRules: { 'false-cjs': ' ', 'no-such-rule': 'x' },
      profile: 'esm-only',
      extra: 1,
    }).problems,
    [
      'attw: unknown setting extra',
      'attw: rule false-cjs is ignored without a reason',
      'attw: unknown rule no-such-rule',
      'attw: profile esm-only without a profileReason',
    ]
  );
  assert.deepEqual(attwArgs({ profile: 'loose', profileReason: 'x' }).problems, [
    'attw: unknown profile loose',
  ]);
});

test("every published package's attw settings are valid", async () => {
  const { readChecks, workspacePackageDir } = await import('../package-types.mjs');
  for (const name of [
    '@thinklogicinc/strapi-plugin-job-runs',
    '@thinklogicinc/strapi-plugin-content-tree',
    '@thinklogicinc/strapi-provider-job-runs-logs-mongodb',
    '@thinklogicinc/job-runs-provider-kit',
  ]) {
    const dir = workspacePackageDir(name);
    assert.ok(dir, name);
    assert.deepEqual(attwArgs(readChecks(dir).attw).problems, [], name);
  }
});
