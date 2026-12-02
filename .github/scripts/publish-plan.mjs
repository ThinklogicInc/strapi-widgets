/**
 * Checks a release tag before the publish workflow stages it on npm
 * (.github/workflows/publish.yml), and finds what to publish:
 *
 *   - the tag is `@thinklogicinc/strapi-plugin-<name>@<version>` (nothing else is accepted, so the
 *     tag never reaches a shell unchecked)
 *   - a plugin in plugins/ has that package name and exactly that version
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

const TAG =
  /^(@thinklogicinc\/strapi-plugin-[a-z0-9]+(?:-[a-z0-9]+)*)@((\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?)$/;

/**
 * `{ name, version, distTag }` for a valid public release tag; throws otherwise. With `dryRun`,
 * versions that stay on the private feed are accepted too (the format is always checked).
 */
export const parseReleaseTag = (tag, { dryRun = false } = {}) => {
  const match = TAG.exec(tag ?? '');
  if (!match) {
    throw new Error('not a release tag (expected @thinklogicinc/strapi-plugin-<name>@<version>)');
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

/** The plugin folder (relative to `root`) whose package.json has this name and version. */
export const findPlugin = (root, { name, version }) => {
  const pluginsDir = join(root, 'plugins');
  const dirs = existsSync(pluginsDir) ? readdirSync(pluginsDir) : [];
  for (const dir of dirs) {
    const manifestPath = join(pluginsDir, dir, 'package.json');
    if (!existsSync(manifestPath)) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.name === name) {
      if (manifest.version !== version) {
        throw new Error(`${name} is at ${manifest.version} in this commit, not ${version}`);
      }
      if (manifest.private) {
        throw new Error(`${name} is private`);
      }
      return `plugins/${dir}`;
    }
  }
  throw new Error(`no plugin named ${name} in plugins/`);
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  try {
    const dryRun = process.env.PUBLISH_DRY_RUN === 'true';
    const release = parseReleaseTag(process.env.RELEASE_TAG, { dryRun });
    if (dryRun) {
      console.log('::notice::Dry run: nothing is staged, and feed-only versions are accepted.');
    }
    const dir = findPlugin(process.cwd(), release);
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
