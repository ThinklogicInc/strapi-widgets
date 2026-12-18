import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  packageTypes,
  packedManifest,
  readChecks,
  typeEntryPoints,
  workspacePackageDir,
} from './package-types.mjs';

const fixture = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'strapi-plugins-package-types-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
};

test('a plugin has one entry point per exported subpath with types', () => {
  const manifest = {
    exports: {
      './package.json': './package.json',
      './strapi-admin': { types: './dist/admin/src/index.d.ts', import: './dist/admin/index.mjs' },
      './strapi-server': {
        types: './dist/server/src/index.d.ts',
        require: './dist/server/index.js',
      },
    },
  };
  assert.deepEqual(typeEntryPoints(manifest), [
    { name: 'strapi-admin', types: './dist/admin/src/index.d.ts' },
    { name: 'strapi-server', types: './dist/server/src/index.d.ts' },
  ]);
});

test('the packed exports win: publishConfig replaces the workspace source paths', () => {
  const manifest = {
    exports: { '.': { types: './src/index.ts' }, './helpers': { types: './src/helpers/index.ts' } },
    publishConfig: {
      exports: {
        '.': { types: './dist/index.d.ts', default: './dist/index.js' },
        './helpers': { types: './dist/helpers/index.d.ts' },
      },
      types: './dist/index.d.ts',
    },
  };
  assert.equal(packedManifest(manifest).types, './dist/index.d.ts');
  assert.deepEqual(typeEntryPoints(manifest), [
    { name: 'index', types: './dist/index.d.ts' },
    { name: 'helpers', types: './dist/helpers/index.d.ts' },
  ]);
});

test('nested conditions are searched, and entries without declaration files are left out', () => {
  assert.deepEqual(
    typeEntryPoints({
      exports: {
        '.': { import: { types: './dist/index.d.mts' }, require: { types: './dist/index.d.ts' } },
        './source': { types: './src/index.ts' },
        './untyped': './dist/untyped.js',
      },
    }),
    [{ name: 'index', types: './dist/index.d.mts' }]
  );
});

test('a package with only "types" and no exports has one entry point', () => {
  assert.deepEqual(typeEntryPoints({ types: './dist/index.d.ts' }), [
    { name: 'index', types: './dist/index.d.ts' },
  ]);
  assert.deepEqual(typeEntryPoints({}), []);
});

test('api/checks.json is optional, and unknown settings are refused', () => {
  const none = fixture({ 'package.json': { name: 'x' } });
  assert.deepEqual(readChecks(none), { bundleDeclarations: false, bundledPackages: [], attw: {} });
  const set = fixture({
    'api/checks.json': { $comment: 'why', bundleDeclarations: true, bundledPackages: ['a'] },
  });
  assert.deepEqual(readChecks(set), { bundleDeclarations: true, bundledPackages: ['a'], attw: {} });
  const typo = fixture({ 'api/checks.json': { bundleDeclaration: true } });
  assert.throws(() => readChecks(typo), /unknown setting\(s\) bundleDeclaration/);
});

test('finds a workspace package folder by name', () => {
  const repo = fixture({
    'plugins/alpha/package.json': { name: '@thinklogicinc/strapi-plugin-alpha' },
    'packages/alpha-kit/package.json': { name: '@thinklogicinc/alpha-provider-kit' },
  });
  assert.equal(
    workspacePackageDir('@thinklogicinc/alpha-provider-kit', repo),
    join(repo, 'packages/alpha-kit')
  );
  assert.equal(
    workspacePackageDir('@thinklogicinc/strapi-plugin-alpha', repo),
    join(repo, 'plugins/alpha')
  );
  assert.equal(workspacePackageDir('@thinklogicinc/nope', repo), null);
});

test('private packages and packages without typed entry points are refused', () => {
  const quiet = { log: () => {} };
  assert.match(
    packageTypes(fixture({ 'package.json': { name: 'p', private: true } }), quiet)[0],
    /is private/
  );
  assert.match(
    packageTypes(fixture({ 'package.json': { name: 'p' } }), quiet)[0],
    /no entry point/
  );
});

// API Extractor itself, on a tiny package: the report is written locally, a matching build passes
// the check, and a changed exported type fails it without touching the committed report.
test('writes the report locally, and the check fails on an API change', {
  timeout: 120_000,
}, () => {
  const dir = fixture({
    'package.json': { name: 'fixture-api', version: '1.0.0', types: './dist/index.d.ts' },
    'dist/index.d.ts': "export type Status = 'a' | 'b';\nexport declare const run: () => Status;\n",
  });
  const quiet = { log: () => {} };
  assert.deepEqual(packageTypes(dir, quiet), []);
  const report = readFileSync(join(dir, 'api', 'index.api.md'), 'utf8');
  assert.match(report, /export type Status = 'a' \| 'b';/);

  assert.deepEqual(packageTypes(dir, { ...quiet, check: true }), []);

  writeFileSync(
    join(dir, 'dist/index.d.ts'),
    "export type Status = 'a' | 'b' | 'c';\nexport declare const run: () => Status;\n"
  );
  const problems = packageTypes(dir, { ...quiet, check: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /doesn't match the build: the public API changed/);
  assert.equal(readFileSync(join(dir, 'api', 'index.api.md'), 'utf8'), report);
});

test('bundling replaces the entry point with one file and removes the other declarations', {
  timeout: 120_000,
}, () => {
  const dir = fixture({
    'package.json': { name: 'fixture-bundle', version: '1.0.0', types: './dist/index.d.ts' },
    'api/checks.json': { bundleDeclarations: true },
    'dist/index.d.ts': "export type { Status } from './status';\n",
    'dist/status.d.ts': "export type Status = 'a' | 'b';\n",
  });
  assert.deepEqual(packageTypes(dir, { log: () => {} }), []);
  const bundled = readFileSync(join(dir, 'dist/index.d.ts'), 'utf8');
  assert.match(bundled, /type Status = 'a' \| 'b'/);
  assert.doesNotMatch(bundled, /from '\.\/status'/);
  assert.throws(() => readFileSync(join(dir, 'dist/status.d.ts')));
  // Running again on the bundled output gives the same report.
  assert.deepEqual(packageTypes(dir, { log: () => {}, check: true }), []);
});
