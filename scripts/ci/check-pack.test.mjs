import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manifestProblems, packProblems } from './check-pack.mjs';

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
