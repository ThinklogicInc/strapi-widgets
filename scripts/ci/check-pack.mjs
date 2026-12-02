/**
 * The published-file check (ADR-0011 check 7, ADR-0004 `files` allowlist): a plugin tarball may
 * only contain package.json, README.md, LICENSE, CHANGELOG.md and dist/, and must contain the
 * README, the licence and both bundles. Its package.json must not keep pnpm-only version
 * protocols (`workspace:`, `catalog:`), which npm can't install. Run by the Pack job of
 * templates/plugin-compat.yml, and again on the exact tarball before a release.
 *
 *   node scripts/ci/check-pack.mjs <tarball.tgz>
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ALLOWED = /^(package\.json|README\.md|LICENSE|CHANGELOG\.md|dist\/.+)$/;
const REQUIRED = ['package.json', 'README.md', 'LICENSE'];
const REQUIRED_PREFIXES = ['dist/server/', 'dist/admin/'];

/** The problems with a tarball's file list (paths inside the archive, `package/` stripped). */
export const packProblems = (files) => {
  const problems = files.filter((f) => !ALLOWED.test(f)).map((f) => `not allowed: ${f}`);
  for (const name of REQUIRED) {
    if (!files.includes(name)) {
      problems.push(`missing: ${name}`);
    }
  }
  for (const prefix of REQUIRED_PREFIXES) {
    if (!files.some((f) => f.startsWith(prefix))) {
      problems.push(`missing: ${prefix}`);
    }
  }
  return problems;
};

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

/** Dependencies in a packed package.json that still use a pnpm-only protocol. */
export const manifestProblems = (manifest) =>
  DEPENDENCY_FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(([, range]) => /^(workspace|catalog):/.test(String(range)))
      .map(([dep, range]) => `${field}.${dep} is "${range}" (pnpm only; npm can't install it)`)
  );

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const tarball = process.argv[2];
  if (!tarball) {
    console.error('usage: check-pack.mjs <tarball.tgz>');
    process.exit(2);
  }
  const listing = spawnSync('tar', ['-tzf', tarball], { encoding: 'utf8' });
  if (listing.status !== 0) {
    console.error(`can't read ${tarball}: ${listing.stderr}`);
    process.exit(2);
  }
  const files = listing.stdout
    .split('\n')
    .filter((line) => line && !line.endsWith('/'))
    .map((line) => line.replace(/^package\//, ''));
  const manifest = spawnSync('tar', ['-xzOf', tarball, 'package/package.json'], {
    encoding: 'utf8',
  });
  const problems = [
    ...packProblems(files),
    ...(manifest.status === 0 ? manifestProblems(JSON.parse(manifest.stdout)) : []),
  ];
  if (problems.length > 0) {
    console.error(`${tarball}:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`${tarball}: ${files.length} files, only the allowed ones.`);
}
