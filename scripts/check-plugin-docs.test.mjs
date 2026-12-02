import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDoc,
  docProblems,
  findProblems,
  missingCompatVersions,
  render,
  splitDoc,
} from './check-plugin-docs.mjs';

const template =
  '# Policy: {{displayName}}\n\n{{plugin-specific}}\n\nShared for `{{packageName}}`.\n';
const vars = { displayName: 'Demo', packageName: '@scope/demo', name: 'demo', folder: 'x/' };

test('render fills known placeholders and keeps the plugin-specific slot', () => {
  assert.equal(
    render('{{displayName}} {{unknown}} {{plugin-specific}}', vars),
    'Demo {{unknown}} {{plugin-specific}}'
  );
});

test('a file built from the template, with a filled section, has no problems', () => {
  const doc = buildDoc(template, vars, '| 1.x | yes |');
  assert.deepEqual(splitDoc(doc).specific, '| 1.x | yes |');
  assert.deepEqual(docProblems(doc, template, vars), []);
});

test('an unfilled section is reported', () => {
  assert.deepEqual(docProblems(buildDoc(template, vars), template, vars), [
    'the plugin-specific section is still empty',
  ]);
});

test('edited shared text is reported with its line', () => {
  const doc = buildDoc(template, vars, 'filled').replace('Shared for', 'Edited for');
  const [problem] = docProblems(doc, template, vars);
  assert.match(problem, /near line 7: expected "Shared for `@scope\/demo`\.", found "Edited for/);
});

test('missing or repeated markers are reported', () => {
  assert.match(docProblems('# no markers\n', template, vars)[0], /needs one/);
  const twice = `${buildDoc(template, vars, 'a')}\n<!-- plugin-specific -->\nb\n<!-- /plugin-specific -->\n`;
  assert.match(docProblems(twice, template, vars)[0], /more than one/);
});

test('README must mention every supported Strapi version, not the informational ones', () => {
  const compat = {
    legs: [{ strapi: '5.47.1' }, { strapi: '5.60.0' }, { strapi: '5.60.0' }],
    informational: [{ strapi: 'latest-5' }],
  };
  assert.deepEqual(missingCompatVersions('Tested on 5.47.1.', compat), ['5.60.0']);
  assert.deepEqual(missingCompatVersions('5.47.1 and 5.60.0', compat), []);
});

test('the workspace currently passes', () => {
  assert.deepEqual(findProblems(), []);
});
