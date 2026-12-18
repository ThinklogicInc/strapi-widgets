/**
 * Shared helpers for the root scripts (dev, dev:lite, check-prereqs). No dependencies.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const isWindows = process.platform === 'win32';

/** Turns off telemetry from the Aspire CLI, the Aspire dashboard, .NET and Strapi. */
export const telemetryOptOut = {
  ASPIRE_CLI_TELEMETRY_OPTOUT: 'true',
  ASPIRE_DASHBOARD_TELEMETRY_OPTOUT: 'true',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  DOTNET_NOLOGO: '1',
  STRAPI_TELEMETRY_DISABLED: 'true',
};

const EXCLUDED_PLUGIN = /^\s*-\s*["']?!plugins\/([A-Za-z0-9._-]+)["']?\s*$/;

/**
 * Plugins excluded from the pnpm workspace (`- "!plugins/<name>"` in pnpm-workspace.yaml).
 * The AppHost reads the same lines, so this file is the single source of truth.
 */
export const excludedPlugins = (workspaceYaml) =>
  workspaceYaml
    .split('\n')
    .map((line) => EXCLUDED_PLUGIN.exec(line)?.[1])
    .filter(Boolean);

/** Workspace plugins: plugins/<name>/package.json with "strapi.kind": "plugin", not excluded. */
export const discoverPlugins = (repoRoot = root) => {
  const pluginsDir = join(repoRoot, 'plugins');
  if (!existsSync(pluginsDir)) {
    return [];
  }
  const excluded = new Set(
    excludedPlugins(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8'))
  );
  return readdirSync(pluginsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !excluded.has(entry.name))
    .map((entry) => {
      const dir = join(pluginsDir, entry.name);
      const manifest = join(dir, 'package.json');
      if (!existsSync(manifest)) {
        return null;
      }
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      return pkg?.strapi?.kind === 'plugin'
        ? { name: entry.name, packageName: pkg.name, dir }
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
};

/**
 * The published package names that belong to a plugin `@thinklogicinc/strapi-plugin-<plugin>`
 * (ADR-0005, "Providers match the plugin's major", and its 2026-12-14 amendment):
 *
 *   - its providers, `@thinklogicinc/strapi-provider-<plugin>-…` (kind `provider`)
 *   - its provider kit, exactly `@thinklogicinc/<plugin>-provider-kit` (kind `kit`): the
 *     contracts and conformance suites for provider authors. It isn't a provider, so it doesn't
 *     take a provider's name, but it's released like one.
 *
 * `null` for any other name. The mirror's publish plan (mirror/.github/scripts/publish-plan.mjs)
 * applies the same rule on GitHub; its tests check the two agree.
 */
export const pluginPackageKind = (pluginShortName, packageName) => {
  if (packageName === `@thinklogicinc/${pluginShortName}-provider-kit`) {
    return 'kit';
  }
  return packageName?.startsWith(`@thinklogicinc/strapi-provider-${pluginShortName}-`)
    ? 'provider'
    : null;
};

/**
 * A plugin's own published packages besides the plugin (`pluginPackageKind`): the published (not
 * private) packages/<name> that are its providers or its provider kit. They're released from the
 * plugin's pipeline, with the plugin's major. `dir` is relative to the repository root; `kind` is
 * `provider` or `kit`.
 */
export const pluginProviders = (pluginPackageName, repoRoot = root) => {
  const short = /^@thinklogicinc\/strapi-plugin-([a-z0-9-]+)$/.exec(pluginPackageName)?.[1];
  const packagesDir = join(repoRoot, 'packages');
  if (!short || !existsSync(packagesDir)) {
    return [];
  }
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const manifest = join(packagesDir, entry.name, 'package.json');
      if (!existsSync(manifest)) {
        return null;
      }
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      const kind = pkg.private ? null : pluginPackageKind(short, pkg.name);
      return kind
        ? { dir: `packages/${entry.name}`, packageName: pkg.name, version: pkg.version, kind }
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.dir.localeCompare(b.dir));
};

/** Runs a command and returns its trimmed stdout, or null if it can't run or fails. */
export const output = (command, args) => {
  // pnpm is a .cmd file on Windows, which Node only runs through a shell.
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    shell: isWindows && command === 'pnpm',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 30_000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
};
