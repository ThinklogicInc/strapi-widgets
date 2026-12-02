/**
 * Each plugin has its own public SECURITY.md and CONTRIBUTING.md (owner decision, 2026-11-25).
 * Their wording is shared: it comes from scripts/templates/plugin-docs/, and only the part
 * between `<!-- plugin-specific -->` and `<!-- /plugin-specific -->` differs per plugin.
 * `pnpm check` fails when a plugin is missing either file or its shared text has drifted from the
 * template, and when a plugin's README doesn't mention every Strapi version in its compat.json.
 *
 *   pnpm run check-plugin-docs            report problems
 *   pnpm run check-plugin-docs --write    create missing files and re-apply the template,
 *                                         keeping each plugin-specific part as it is
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverPlugins, root } from './lib/workspace.mjs';

export const DOCS = ['SECURITY.md', 'CONTRIBUTING.md'];
const OPEN = '<!-- plugin-specific -->';
const CLOSE = '<!-- /plugin-specific -->';
const SLOT = '{{plugin-specific}}';
const TODO = 'TODO: describe this for the plugin.';

/** Fills `{{key}}` placeholders, leaving the plugin-specific slot in place. */
export const render = (template, vars) =>
  template.replace(/\{\{([a-zA-Z]+)\}\}/g, (match, key) =>
    Object.hasOwn(vars, key) ? vars[key] : match
  );

/**
 * Splits a plugin's file into its plugin-specific part and the shared text (with the part
 * replaced by the template's slot). Returns `{ error }` when the markers are missing or repeated.
 */
export const splitDoc = (text) => {
  const start = text.indexOf(OPEN);
  const end = text.indexOf(CLOSE);
  if (start === -1 || end === -1 || end < start) {
    return { error: `needs one ${OPEN} … ${CLOSE} section` };
  }
  if (text.indexOf(OPEN, start + 1) !== -1 || text.indexOf(CLOSE, end + 1) !== -1) {
    return { error: `has more than one ${OPEN} section` };
  }
  const shared = text.slice(0, start) + SLOT + text.slice(end + CLOSE.length);
  return {
    specific: text
      .slice(start + OPEN.length, end)
      .replace(/^\n/, '')
      .replace(/\n$/, ''),
    shared,
    // Where the section sits, to turn a line of `shared` back into a line of the file.
    slotLine: text.slice(0, start).split('\n').length - 1,
    extraLines: text.slice(start, end + CLOSE.length).split('\n').length - 1,
  };
};

/** The file a template produces for a plugin, with the given plugin-specific part. */
export const buildDoc = (template, vars, specific = TODO) =>
  render(template, vars).replace(SLOT, `${OPEN}\n${specific}\n${CLOSE}`);

/** Problems with one plugin's copy of a shared document. */
export const docProblems = (text, template, vars) => {
  const parts = splitDoc(text);
  if (parts.error) {
    return [parts.error];
  }
  const problems = [];
  if (parts.specific.trim() === '' || parts.specific.includes(TODO)) {
    problems.push('the plugin-specific section is still empty');
  }
  const expected = render(template, vars).split('\n');
  const actual = parts.shared.split('\n');
  const line = expected.findIndex((value, i) => value !== actual[i]);
  if (line !== -1 || actual.length !== expected.length) {
    const at = line === -1 ? expected.length : line;
    const fileLine = at > parts.slotLine ? at + 1 + parts.extraLines : at + 1;
    problems.push(
      `shared text differs from the template near line ${fileLine}: expected "${
        expected[at] ?? '(end of file)'
      }", found "${actual[at] ?? '(end of file)'}"`
    );
  }
  return problems;
};

/** Strapi versions from compat.json's supported legs that the README never mentions. */
export const missingCompatVersions = (readme, compat) =>
  [...new Set((compat.legs ?? []).map((leg) => leg.strapi))].filter(
    (version) => !readme.includes(version)
  );

const pluginVars = (plugin) => {
  const pkg = JSON.parse(readFileSync(join(plugin.dir, 'package.json'), 'utf8'));
  return {
    name: plugin.name,
    packageName: pkg.name,
    displayName: pkg.strapi?.displayName ?? plugin.name,
    folder: `plugins/${plugin.name}/`,
  };
};

const templateText = (doc, repoRoot) =>
  readFileSync(join(repoRoot, 'scripts', 'templates', 'plugin-docs', doc), 'utf8');

export const findProblems = (repoRoot = root) => {
  const problems = [];
  for (const plugin of discoverPlugins(repoRoot)) {
    const vars = pluginVars(plugin);
    for (const doc of DOCS) {
      const file = join(plugin.dir, doc);
      const where = relative(repoRoot, file);
      if (!existsSync(file)) {
        problems.push(`${where}: missing`);
        continue;
      }
      for (const problem of docProblems(
        readFileSync(file, 'utf8'),
        templateText(doc, repoRoot),
        vars
      )) {
        problems.push(`${where}: ${problem}`);
      }
    }
    const compatFile = join(plugin.dir, 'compat.json');
    const readmeFile = join(plugin.dir, 'README.md');
    if (existsSync(compatFile) && existsSync(readmeFile)) {
      const missing = missingCompatVersions(
        readFileSync(readmeFile, 'utf8'),
        JSON.parse(readFileSync(compatFile, 'utf8'))
      );
      if (missing.length > 0) {
        problems.push(
          `${relative(repoRoot, readmeFile)}: doesn't list tested Strapi version(s) ${missing.join(', ')} from compat.json`
        );
      }
    }
  }
  return problems;
};

/** Creates missing files and re-applies the templates. Returns the files it wrote. */
export const writeDocs = (repoRoot = root) => {
  const written = [];
  for (const plugin of discoverPlugins(repoRoot)) {
    const vars = pluginVars(plugin);
    for (const doc of DOCS) {
      const file = join(plugin.dir, doc);
      const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
      const specific = current === null ? TODO : splitDoc(current).specific;
      if (specific === undefined) {
        throw new Error(`${relative(repoRoot, file)}: ${splitDoc(current).error}; fix it by hand`);
      }
      const next = buildDoc(templateText(doc, repoRoot), vars, specific);
      if (next !== current) {
        writeFileSync(file, next);
        written.push(relative(repoRoot, file));
      }
    }
  }
  return written;
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  if (process.argv.includes('--write')) {
    const written = writeDocs();
    console.log(written.length > 0 ? `Wrote ${written.join(', ')}` : 'Nothing to write.');
  }
  const problems = findProblems();
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    console.error(
      `\n${problems.length} problem(s) in the plugins' public docs. Shared wording lives in scripts/templates/plugin-docs/; run \`pnpm run check-plugin-docs --write\` to re-apply it.`
    );
    process.exit(1);
  }
  console.log(
    'Plugin docs: SECURITY.md and CONTRIBUTING.md match the templates, and READMEs list their tested Strapi versions.'
  );
}
