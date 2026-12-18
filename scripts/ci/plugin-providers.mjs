/**
 * Prints a plugin's provider folders (scripts/lib/workspace.mjs `pluginProviders`), one per line,
 * for the pipeline steps that pack them (templates/plugin-compat.yml). Prints nothing for a plugin
 * without providers.
 *
 *   node scripts/ci/plugin-providers.mjs <plugin package name>
 */
import { pluginProviders } from '../lib/workspace.mjs';

const [packageName] = process.argv.slice(2);
if (!packageName) {
  console.error('usage: plugin-providers.mjs <plugin package name>');
  process.exit(2);
}
for (const provider of pluginProviders(packageName)) {
  console.log(provider.dir);
}
