/**
 * The published-file check (ADR-0011 check 7, ADR-0004 `files` allowlist): a tarball may only
 * contain package.json, README.md, LICENSE, CHANGELOG.md and dist/, and must contain the README,
 * the licence and its build: a plugin's two bundles (dist/server/, dist/admin/), or a provider's
 * entry point and types (dist/index.js, dist/index.d.ts; a package named
 * `@thinklogicinc/strapi-provider-…`, job-runs v0.9.0), or a provider kit's, which has the same
 * layout (`@thinklogicinc/<plugin>-provider-kit`, job-runs v1.0.0). Its package.json must not keep pnpm-only version
 * protocols (`workspace:`, `catalog:`), which npm can't install. Run by the Pack job of
 * templates/plugin-compat.yml, and again on the exact tarball before a release.
 *
 * With --public (a tarball for public npm: the publish workflow, the mirror's packs), its text
 * files must also carry nothing private: no `<!-- mirror:… -->` markers (the mirror export
 * resolves them, a plain pack doesn't), no private feed and no link to the private repository.
 * Feed tarballs keep the private README sections on purpose, so they're checked without it.
 *
 * Every tarball's types are then checked with @arethetypeswrong/cli (attw): each entry point must
 * resolve to types under every TypeScript module setting adopters use (ADR-0004, "Checks on every
 * published package's types and API"). A package may ignore a rule or narrow the profile only with
 * a reason, in its `api/checks.json` (`attw.ignoreRules`: rule → reason; `attw.profile` with
 * `attw.profileReason`). attw runs offline (`--no-definitely-typed`).
 *
 *   node scripts/ci/check-pack.mjs [--public] <tarball.tgz>
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { isWindows, root } from '../lib/workspace.mjs';
import { readChecks, workspacePackageDir } from '../package-types.mjs';

const ALLOWED = /^(package\.json|README\.md|LICENSE|CHANGELOG\.md|dist\/.+)$/;
const REQUIRED = ['package.json', 'README.md', 'LICENSE'];
const REQUIRED_BUILD = {
  plugin: ['dist/server/', 'dist/admin/'],
  provider: ['dist/index.js', 'dist/index.d.ts'],
  kit: ['dist/index.js', 'dist/index.d.ts'],
};

/** What a packed package.json says the tarball is: one of our providers, a provider kit, or a plugin. */
export const packKind = (manifest) => {
  const name = manifest?.name ?? '';
  if (/^@thinklogicinc\/strapi-provider-/.test(name)) {
    return 'provider';
  }
  return /^@thinklogicinc\/[a-z0-9-]+-provider-kit$/.test(name) ? 'kit' : 'plugin';
};

/**
 * The problems with a tarball's file list (paths inside the archive, `package/` stripped). A
 * required build entry ending in `/` is a folder that must hold something; otherwise a file.
 */
export const packProblems = (files, kind = 'plugin') => {
  const problems = files.filter((f) => !ALLOWED.test(f)).map((f) => `not allowed: ${f}`);
  for (const name of REQUIRED) {
    if (!files.includes(name)) {
      problems.push(`missing: ${name}`);
    }
  }
  for (const entry of REQUIRED_BUILD[kind]) {
    const found = entry.endsWith('/')
      ? files.some((f) => f.startsWith(entry))
      : files.includes(entry);
    if (!found) {
      problems.push(`missing: ${entry}`);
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

const ATTW_RULES = new Set([
  'no-resolution',
  'untyped-resolution',
  'false-cjs',
  'false-esm',
  'cjs-resolves-to-esm',
  'fallback-condition',
  'cjs-only-exports-default',
  'named-exports',
  'false-export-default',
  'missing-export-equals',
  'unexpected-module-syntax',
  'internal-resolution-error',
]);
const ATTW_PROFILES = new Set(['strict', 'node16', 'esm-only']);
const ATTW_SETTINGS = new Set(['ignoreRules', 'profile', 'profileReason']);

/**
 * The attw arguments for a package's `api/checks.json` `attw` settings, or the problems with them:
 * every ignored rule and every profile other than `strict` needs a reason.
 */
export const attwArgs = (settings = {}) => {
  const problems = Object.keys(settings)
    .filter((key) => !ATTW_SETTINGS.has(key))
    .map((key) => `attw: unknown setting ${key}`);
  const ignored = Object.entries(settings.ignoreRules ?? {});
  for (const [rule, reason] of ignored) {
    if (!ATTW_RULES.has(rule)) {
      problems.push(`attw: unknown rule ${rule}`);
    } else if (typeof reason !== 'string' || reason.trim() === '') {
      problems.push(`attw: rule ${rule} is ignored without a reason`);
    }
  }
  const profile = settings.profile ?? 'strict';
  if (!ATTW_PROFILES.has(profile)) {
    problems.push(`attw: unknown profile ${profile}`);
  } else if (profile !== 'strict' && !settings.profileReason?.trim()) {
    problems.push(`attw: profile ${profile} without a profileReason`);
  }
  return {
    problems,
    args: [
      '--no-definitely-typed',
      '--no-emoji',
      '--no-color',
      '--format',
      'table-flipped',
      '--profile',
      profile,
      ...(ignored.length > 0 ? ['--ignore-rules', ...ignored.map(([rule]) => rule)] : []),
    ],
  };
};

/** Runs attw on a tarball with its package's settings; returns the problems. */
const typeProblems = (tarball, packageName) => {
  const dir = packageName ? workspacePackageDir(packageName) : null;
  const { problems, args } = attwArgs(dir ? readChecks(dir).attw : {});
  if (problems.length > 0) {
    return problems;
  }
  const result = spawnSync('pnpm', ['exec', 'attw', tarball, ...args], {
    cwd: root,
    encoding: 'utf8',
    shell: isWindows,
  });
  if (result.status === 0) {
    return [];
  }
  return [`attw: the types don't resolve for every adopter:\n${result.stdout}${result.stderr}`];
};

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
  const packed = manifest.status === 0 ? JSON.parse(manifest.stdout) : null;
  const kind = packKind(packed);
  const problems = [
    ...packProblems(files, kind),
    ...(packed ? manifestProblems(packed) : []),
    ...publicProblems(texts),
  ];
  // Only a tarball whose files are right is worth checking for types.
  if (problems.length === 0) {
    problems.push(...typeProblems(tarball, packed?.name));
  }
  if (problems.length > 0) {
    console.error(`${tarball}:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(
    `${tarball}: a ${kind}, ${files.length} files, only the allowed ones${isPublic ? ', nothing private' : ''}, types resolve.`
  );
}
