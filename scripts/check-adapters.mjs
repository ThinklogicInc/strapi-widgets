/**
 * The unstable-API rule (ADR-0015 decision 5): Strapi's `unstable_*` exports may only be used
 * inside a plugin's `admin/src/adapters/` or `server/src/adapters/`, so a Strapi release that
 * renames them has one place to fix. Checks every Strapi plugin in the workspace (plugins/* that
 * aren't excluded, and packages/* such as the fixture plugin).
 *
 *   pnpm run check-adapters
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverPlugins, root } from './lib/workspace.mjs';

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const UNSTABLE = /\bunstable_[A-Za-z0-9_]+/g;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.turbo', 'coverage']);

/** Every source file under a directory, skipping build output and dependencies. */
const sourceFiles = (dir) => {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return SKIP_DIRS.has(name) ? [] : sourceFiles(path);
    }
    return SOURCE.test(name) ? [path] : [];
  });
};

const isAdapterFile = (pluginDir, file) => {
  const parts = relative(pluginDir, file).split(sep);
  return (
    (parts[0] === 'admin' || parts[0] === 'server') && parts[1] === 'src' && parts[2] === 'adapters'
  );
};

/** Pure enough to test: the violations in one plugin folder. */
export const findViolations = (pluginDir) =>
  ['admin', 'server'].flatMap((side) =>
    sourceFiles(join(pluginDir, side, 'src'))
      .filter((file) => !isAdapterFile(pluginDir, file))
      .flatMap((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((line, i) =>
            [...line.matchAll(UNSTABLE)].map((m) => ({
              file: relative(pluginDir, file),
              line: i + 1,
              name: m[0],
            }))
          )
      )
  );

/** Workspace plugins plus Strapi plugins under packages/ (e.g. the fixture plugin). */
export const pluginsToCheck = (repoRoot = root) => {
  const packagesDir = join(repoRoot, 'packages');
  const fromPackages = existsSync(packagesDir)
    ? readdirSync(packagesDir)
        .map((name) => join(packagesDir, name))
        .filter((dir) => {
          const manifest = join(dir, 'package.json');
          return (
            existsSync(manifest) &&
            JSON.parse(readFileSync(manifest, 'utf8'))?.strapi?.kind === 'plugin'
          );
        })
    : [];
  return [...discoverPlugins(repoRoot).map((p) => p.dir), ...fromPackages];
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const plugins = pluginsToCheck();
  let total = 0;
  for (const dir of plugins) {
    for (const v of findViolations(dir)) {
      total += 1;
      console.error(
        `${relative(root, dir)}/${v.file}:${v.line}: ${v.name} outside an adapters/ folder`
      );
    }
  }
  if (total > 0) {
    console.error(
      `\n${total} use(s) of unstable Strapi APIs outside admin/src/adapters/ or server/src/adapters/ (ADR-0015 decision 5).`
    );
    process.exit(1);
  }
  console.log(
    `Adapter rule: ${plugins.length} plugin(s) checked, no unstable APIs outside adapters/.`
  );
}
