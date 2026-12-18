/**
 * The public API of a published package, after its build (ADR-0004, "Checks on every published
 * package's types and API"; job-runs v1.0.0 PR 2). Every published package's `build` script ends
 * with it:
 *
 *   node ../../scripts/package-types.mjs .            (from the package's folder)
 *   node scripts/package-types.mjs <package dir> [--check | --update]
 *
 * For each entry point the packed package has types for (`publishConfig.exports`, else `exports`;
 * every `types` condition), API Extractor writes a report of the public API to
 * `<package>/api/<entry>.api.md`. The reports are committed, so a change to the public API shows
 * up in review:
 *   - locally (the default, or --update) a changed report is rewritten: commit it with the change;
 *   - in CI (TF_BUILD or CI set, or --check) a report that doesn't match fails the build. An API
 *     change nobody reviewed can't be released.
 *
 * Opt in per package with `api/checks.json`:
 *   - `"bundleDeclarations": true` replaces each entry point's .d.ts with one file holding all the
 *     declarations it needs, and deletes the build's other .d.ts files. A package does this when
 *     its declarations import something adopters don't install, such as an unpublished workspace
 *     package. List those in `"bundledPackages"`: their declarations are copied in, not imported.
 *     A bundled workspace package is built first (its packed types, `publishConfig.types`), so
 *     the copy is never stale.
 *   - `"attw"`: settings for the type-resolution check on the tarball (scripts/ci/check-pack.mjs).
 *
 * API Extractor analyses with its own TypeScript, not the workspace's 5.9.3: it reads only .d.ts
 * files, so the difference doesn't change what we build.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isWindows, root } from './lib/workspace.mjs';

/** The settings a package may put in `api/checks.json`. */
const KNOWN_SETTINGS = new Set(['$comment', 'bundleDeclarations', 'bundledPackages', 'attw']);

/** Reads `<dir>/api/checks.json`; a package without one gets the defaults. */
export const readChecks = (packageDir) => {
  const file = join(packageDir, 'api', 'checks.json');
  const checks = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const unknown = Object.keys(checks).filter((key) => !KNOWN_SETTINGS.has(key));
  if (unknown.length > 0) {
    throw new Error(`${file}: unknown setting(s) ${unknown.join(', ')}`);
  }
  return {
    bundleDeclarations: checks.bundleDeclarations === true,
    bundledPackages: checks.bundledPackages ?? [],
    attw: checks.attw ?? {},
  };
};

/** The manifest as it's packed: pnpm swaps in `publishConfig`'s exports and types. */
export const packedManifest = (manifest) => ({
  ...manifest,
  ...(manifest.publishConfig?.exports ? { exports: manifest.publishConfig.exports } : {}),
  ...(manifest.publishConfig?.types ? { types: manifest.publishConfig.types } : {}),
});

/** Finds the `types` condition in an export's value, however deeply nested. */
const typesOf = (value) => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (typeof value.types === 'string') {
    return value.types;
  }
  for (const nested of Object.values(value)) {
    const found = typesOf(nested);
    if (found) {
      return found;
    }
  }
  return null;
};

/**
 * The entry points with types in a packed manifest: `{ name, types }`, where `name` is the report's
 * file name (`index` for `.`, otherwise the subpath, `strapi-server` for `./strapi-server`).
 */
export const typeEntryPoints = (manifest) => {
  const packed = packedManifest(manifest);
  const exportsField = packed.exports;
  if (!exportsField || typeof exportsField === 'string') {
    return packed.types ? [{ name: 'index', types: packed.types }] : [];
  }
  return Object.entries(exportsField)
    .filter(([subpath]) => subpath.startsWith('.') && !subpath.endsWith('.json'))
    .map(([subpath, value]) => ({
      name: subpath === '.' ? 'index' : subpath.replace(/^\.\//, '').replaceAll('/', '-'),
      types: typesOf(value),
    }))
    .filter((entry) => /\.d\.(m|c)?ts$/.test(entry.types ?? ''));
};

/** The workspace folder of a package, from its name (plugins/* and packages/*). */
export const workspacePackageDir = (name, repoRoot = root) => {
  for (const parent of ['plugins', 'packages']) {
    const base = join(repoRoot, parent);
    if (!existsSync(base)) {
      continue;
    }
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const manifest = join(base, entry.name, 'package.json');
      if (
        entry.isDirectory() &&
        existsSync(manifest) &&
        JSON.parse(readFileSync(manifest, 'utf8')).name === name
      ) {
        return join(base, entry.name);
      }
    }
  }
  return null;
};

/** Every .d.ts (and .d.ts.map) file under a folder. */
const declarationFiles = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.d\.(c|m)?ts(\.map)?$/.test(entry.name))
        .map((entry) => join(entry.parentPath, entry.name))
    : [];

/** The API Extractor config for one entry point (no config file: every package uses this). */
export const extractorConfig = ({
  packageDir,
  entry,
  checks,
  paths,
  reportFolder,
  tempFolder,
  rollup,
}) => ({
  projectFolder: packageDir,
  mainEntryPointFilePath: join(packageDir, entry.types),
  bundledPackages: checks.bundledPackages,
  compiler: {
    overrideTsconfig: {
      compilerOptions: {
        module: 'nodenext',
        moduleResolution: 'nodenext',
        strict: true,
        skipLibCheck: true,
        jsx: 'react-jsx',
        ...(Object.keys(paths).length > 0 ? { paths } : {}),
      },
      files: [join(packageDir, entry.types)],
    },
  },
  apiReport: {
    enabled: true,
    reportFolder,
    reportTempFolder: tempFolder,
    reportFileName: entry.name,
  },
  docModel: { enabled: false },
  dtsRollup: { enabled: Boolean(rollup), untrimmedFilePath: rollup ?? '' },
  tsdocMetadata: { enabled: false },
  messages: {
    // The report is the point. API Extractor's style rules (release tags such as @public, missing
    // docs, TSDoc syntax) aren't used here, and outside a local build any warning fails the run,
    // so only real problems are reported: declarations that don't compile.
    compilerMessageReporting: { default: { logLevel: 'error' } },
    extractorMessageReporting: { default: { logLevel: 'none' } },
    tsdocMessageReporting: { default: { logLevel: 'none' } },
  },
});

const run = (command, args, options) =>
  spawnSync(command, args, {
    stdio: 'inherit',
    shell: isWindows && command === 'pnpm',
    ...options,
  });

/**
 * Writes or checks a package's API reports, and bundles its declarations if it opts in. Returns
 * the problems (an empty list when all is well).
 */
export const packageTypes = (packageDir, { check = false, log = console.log } = {}) => {
  const dir = resolve(packageDir);
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (manifest.private) {
    return [`${manifest.name} is private: only published packages have API reports`];
  }
  const checks = readChecks(dir);
  const entries = typeEntryPoints(manifest);
  if (entries.length === 0) {
    return [`${manifest.name}: no entry point with types in its packed exports`];
  }

  // Bundled workspace packages: build them, then point their name at their packed types.
  const paths = {};
  for (const name of checks.bundledPackages) {
    const bundledDir = workspacePackageDir(name);
    if (!bundledDir) {
      continue; // An npm package: API Extractor finds its .d.ts in node_modules.
    }
    const built = run('pnpm', ['--filter', name, 'run', 'build'], { cwd: root });
    if (built.status !== 0) {
      return [`can't build ${name}, which ${manifest.name} bundles`];
    }
    const bundledTypes = packedManifest(
      JSON.parse(readFileSync(join(bundledDir, 'package.json'), 'utf8'))
    ).types;
    if (!bundledTypes || !existsSync(join(bundledDir, bundledTypes))) {
      return [`${name} has no packed types file (publishConfig.types) to bundle`];
    }
    paths[name] = [join(bundledDir, bundledTypes)];
    for (const entry of typeEntryPoints(
      JSON.parse(readFileSync(join(bundledDir, 'package.json'), 'utf8'))
    )) {
      if (entry.name !== 'index') {
        paths[`${name}/${entry.name}`] = [join(bundledDir, entry.types)];
      }
    }
  }

  const require = createRequire(import.meta.url);
  const { Extractor, ExtractorConfig } = require('@microsoft/api-extractor');
  const reportFolder = join(dir, 'api');
  const tempFolder = join(dir, 'node_modules', '.api-report');
  mkdirSync(reportFolder, { recursive: true });
  mkdirSync(tempFolder, { recursive: true });

  const problems = [];
  const rollups = [];
  for (const entry of entries) {
    if (!existsSync(join(dir, entry.types))) {
      problems.push(`${entry.types} is missing: build ${manifest.name} first`);
      continue;
    }
    const rollup = checks.bundleDeclarations ? join(tempFolder, `${entry.name}.d.ts`) : null;
    const configObject = extractorConfig({
      packageDir: dir,
      entry,
      checks,
      paths,
      reportFolder,
      tempFolder,
      rollup,
    });
    const config = ExtractorConfig.prepare({
      configObject,
      configObjectFullPath: join(dir, 'api', 'checks.json'),
      packageJsonFullPath: join(dir, 'package.json'),
    });
    const result = Extractor.invoke(config, { localBuild: !check, showVerboseMessages: false });
    const report = relative(root, join(reportFolder, `${entry.name}.api.md`));
    if (!result.succeeded) {
      problems.push(
        check && result.apiReportChanged
          ? `${report} doesn't match the build: the public API changed. Build locally to update the report, review it and commit it`
          : `API Extractor failed on ${entry.types} (${result.errorCount} error(s))`
      );
      continue;
    }
    log(
      `${manifest.name} ${entry.name}: ${result.apiReportChanged ? `API changed, ${report} updated: review and commit it` : 'API report current'}`
    );
    if (rollup) {
      rollups.push({ entry, rollup });
    }
  }
  if (problems.length > 0 || rollups.length === 0) {
    return problems;
  }

  // Bundle: every other declaration file goes, then each entry point gets its single file.
  for (const file of declarationFiles(join(dir, 'dist'))) {
    rmSync(file);
  }
  for (const { entry, rollup } of rollups) {
    const target = join(dir, entry.types);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(rollup, 'utf8'));
    log(`${manifest.name} ${entry.name}: declarations bundled into ${entry.types}`);
  }
  return problems;
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const args = process.argv.slice(2);
  const flags = args.filter((arg) => arg.startsWith('--'));
  const [packageDir, ...rest] = args.filter((arg) => !arg.startsWith('--'));
  const unknown = flags.filter((flag) => flag !== '--check' && flag !== '--update');
  if (!packageDir || rest.length > 0 || unknown.length > 0 || flags.length > 1) {
    console.error('usage: package-types.mjs <package dir> [--check | --update]');
    process.exit(2);
  }
  const inCi = Boolean(process.env.TF_BUILD || process.env.CI);
  const check = flags.includes('--check') || (inCi && !flags.includes('--update'));
  const problems = packageTypes(packageDir, { check });
  if (problems.length > 0) {
    console.error(problems.map((problem) => `package-types: ${problem}`).join('\n'));
    process.exit(1);
  }
}
