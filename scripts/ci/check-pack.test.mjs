import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manifestProblems, packProblems, publicProblems } from './check-pack.mjs';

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
