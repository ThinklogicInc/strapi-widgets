/**
 * Checks a release tag before the publish workflow stages it on npm
 * (.github/workflows/publish.yml), and finds what to publish:
 *
 *   - the tag is `<package>@<version>` for one of our published packages (nothing else is
 *     accepted, so the tag never reaches a shell unchecked):
 *       - a plugin, `@thinklogicinc/strapi-plugin-<plugin>`, in plugins/
 *       - one of its providers, `@thinklogicinc/strapi-provider-<plugin>-…`, in packages/
 *       - its provider kit, `@thinklogicinc/<plugin>-provider-kit`, in packages/
 *     A provider or kit must belong to a plugin in this tree (the same rule as `pluginPackageKind`
 *     in scripts/lib/workspace.mjs; the internal tests check they agree)
 *   - that package has exactly that version, and isn't private
 *   - the version is public: 1.0.0 or later; this workflow never publishes 0.x versions or 1.0.0
 *     release candidates (a package's first version, a release candidate, is staged by hand)
 *   - pre-releases are staged under the `next` dist-tag, everything else under `latest`
 *
 *   RELEASE_TAG=<tag> [PUBLISH_DRY_RUN=true] node .github/scripts/publish-plan.mjs
 *
 * A dry run (a manual run with "dry run" ticked) also accepts the versions that stay on the private
 * feed, so the whole workflow can be rehearsed before the first public version exists. It stages
 * nothing either way.
 *
 * Writes `name`, `dir`, `version` and `dist_tag` to $GITHUB_OUTPUT when it is set.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const TAG = new RegExp(
  `^(@thinklogicinc\\/(?:strapi-plugin-${SLUG}|strapi-provider-${SLUG}|${SLUG}-provider-kit))@((\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?)$`
);

/**
 * `{ name, version, distTag }` for a valid public release tag; throws otherwise. With `dryRun`,
 * versions that stay on the private feed are accepted too (the format is always checked).
 */
export const parseReleaseTag = (tag, { dryRun = false } = {}) => {
  const match = TAG.exec(tag ?? '');
  if (!match) {
    throw new Error(
      'not a release tag (expected @thinklogicinc/strapi-plugin-<name>@<version>, a provider or a provider kit)'
    );
  }
  const [, name, version, major, minor, patch, prerelease] = match;
  const distTag = prerelease ? 'next' : 'latest';
  if (dryRun) {
    return { name, version, distTag };
  }
  if (Number(major) === 0) {
    throw new Error(`${version}: 0.x versions are only released to the private feed`);
  }
  if (prerelease && major === '1' && minor === '0' && patch === '0') {
    throw new Error(`${version}: 1.0.0 release candidates are only released to the private feed`);
  }
  return { name, version, distTag };
};

/**
 * `provider`, `kit` or null: whether `packageName` belongs to the plugin `<pluginShortName>`.
 * Must match `pluginPackageKind` in scripts/lib/workspace.mjs.
 */
export const packageKind = (pluginShortName, packageName) => {
  if (packageName === `@thinklogicinc/${pluginShortName}-provider-kit`) {
    return 'kit';
  }
  return packageName?.startsWith(`@thinklogicinc/strapi-provider-${pluginShortName}-`)
    ? 'provider'
    : null;
};

/** `{ dir, manifest }` for each folder under `root/<parent>` with a package.json. */
const manifests = (root, parent) => {
  const parentDir = join(root, parent);
  const dirs = existsSync(parentDir) ? readdirSync(parentDir) : [];
  return dirs
    .filter((dir) => existsSync(join(parentDir, dir, 'package.json')))
    .map((dir) => ({
      dir: `${parent}/${dir}`,
      manifest: JSON.parse(readFileSync(join(parentDir, dir, 'package.json'), 'utf8')),
    }));
};

/**
 * The folder (relative to `root`) of the package with this name and version: a plugin in
 * plugins/, or a provider or kit in packages/ that belongs to one of those plugins.
 */
export const findPackage = (root, { name, version }) => {
  const plugins = manifests(root, 'plugins');
  const pluginShortNames = plugins
    .map(({ manifest }) => /^@thinklogicinc\/strapi-plugin-([a-z0-9-]+)$/.exec(manifest.name)?.[1])
    .filter(Boolean);
  const candidates = [
    ...plugins,
    ...manifests(root, 'packages').filter(({ manifest }) =>
      pluginShortNames.some((short) => packageKind(short, manifest.name))
    ),
  ];
  const found = candidates.find(({ manifest }) => manifest.name === name);
  if (!found) {
    throw new Error(
      `no published package named ${name} in plugins/ or packages/ (or no plugin it belongs to)`
    );
  }
  if (found.manifest.version !== version) {
    throw new Error(`${name} is at ${found.manifest.version} in this commit, not ${version}`);
  }
  if (found.manifest.private) {
    throw new Error(`${name} is private`);
  }
  return found.dir;
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  try {
    const dryRun = process.env.PUBLISH_DRY_RUN === 'true';
    const release = parseReleaseTag(process.env.RELEASE_TAG, { dryRun });
    if (dryRun) {
      console.log('::notice::Dry run: nothing is staged, and feed-only versions are accepted.');
    }
    const dir = findPackage(process.cwd(), release);
    console.log(`Stage ${release.name}@${release.version} from ${dir} under "${release.distTag}"`);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `name=${release.name}\ndir=${dir}\nversion=${release.version}\ndist_tag=${release.distTag}\n`
      );
    }
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
