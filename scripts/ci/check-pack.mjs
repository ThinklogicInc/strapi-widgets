/**
 * The published-file check (ADR-0011 check 7, ADR-0004 `files` allowlist): a plugin tarball may
 * only contain package.json, README.md, LICENSE, CHANGELOG.md and dist/, and must contain the
 * README, the licence and both bundles. Its package.json must not keep pnpm-only version
 * protocols (`workspace:`, `catalog:`), which npm can't install. Run by the Pack job of
 * templates/plugin-compat.yml, and again on the exact tarball before a release.
 *
 * With --public (a tarball for public npm: the publish workflow, the mirror's packs), its text
 * files must also carry nothing private: no `<!-- mirror:… -->` markers (the mirror export
 * resolves them, a plain pack doesn't), no private feed and no link to the private repository.
 * Feed tarballs keep the private README sections on purpose, so they're checked without it.
 *
 *   node scripts/ci/check-pack.mjs [--public] <tarball.tgz>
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

/** The text files a public tarball's check reads (paths inside the archive, `package/` stripped). */
export const PUBLIC_TEXT_FILES = ['README.md', 'CHANGELOG.md', 'LICENSE', 'package.json'];

const PRIVATE_PATTERNS = [
  [/<!--\s*\/?mirror:(private|public)\b/, 'an unresolved mirror marker (pack the exported tree)'],
  [/pkgs\.dev\.azure\.com\//, 'the private feed'],
  [
    /(?<!pkgs\.)dev\.azure\.com\/thinklogicinc\//,
    'a link to the private Azure DevOps organisation',
  ],
  [/\bprivate feed\b/i, 'mentions the private feed'],
];

/** Private content in a public tarball's text files: `{ name, text }` pairs. */
export const publicProblems = (files) =>
  files.flatMap(({ name, text }) =>
    text
      .split('\n')
      .flatMap((line, i) =>
        PRIVATE_PATTERNS.filter(([pattern]) => pattern.test(line)).map(
          ([, what]) => `${name}:${i + 1}: ${what}`
        )
      )
  );

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const args = process.argv.slice(2);
  const isPublic = args.includes('--public');
  const [tarball, ...rest] = args.filter((arg) => arg !== '--public');
  if (!tarball || rest.length > 0 || tarball.startsWith('--')) {
    console.error('usage: check-pack.mjs [--public] <tarball.tgz>');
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
  const texts = isPublic
    ? PUBLIC_TEXT_FILES.filter((name) => files.includes(name)).map((name) => ({
        name,
        text: spawnSync('tar', ['-xzOf', tarball, `package/${name}`], { encoding: 'utf8' }).stdout,
      }))
    : [];
  const problems = [
    ...packProblems(files),
    ...(manifest.status === 0 ? manifestProblems(JSON.parse(manifest.stdout)) : []),
    ...publicProblems(texts),
  ];
  if (problems.length > 0) {
    console.error(`${tarball}:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(
    `${tarball}: ${files.length} files, only the allowed ones${isPublic ? ', nothing private' : ''}.`
  );
}
