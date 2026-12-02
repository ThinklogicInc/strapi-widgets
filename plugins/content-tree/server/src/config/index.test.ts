import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_DEPTH, MAX_MAX_DEPTH, MIN_MAX_DEPTH } from '../constants';
import config from './index';

// OWASP A02 (security.md): the configuration is checked at startup, so a mistake stops Strapi
// instead of silently enabling something unexpected.
describe('plugin configuration', () => {
  const validate = (value: unknown) => () => config.validator(value as never);

  it('has safe defaults: no content types enabled, the default depth, no name overrides', () => {
    expect(config.default).toEqual({
      contentTypes: [],
      maxDepth: DEFAULT_MAX_DEPTH,
      nameFields: {},
    });
    expect(validate(undefined)).not.toThrow();
    expect(validate({})).not.toThrow();
  });

  it('accepts a valid configuration', () => {
    expect(
      validate({
        contentTypes: ['api::page.page', 'api::article.article'],
        maxDepth: MAX_MAX_DEPTH,
        nameFields: { 'api::page.page': 'title' },
      })
    ).not.toThrow();
    expect(validate({ maxDepth: MIN_MAX_DEPTH })).not.toThrow();
  });

  it.each([
    ['a string', 'api::page.page'],
    ['an object', { 'api::page.page': true }],
    ['an empty uid', ['api::page.page', '  ']],
    ['a non-string uid', ['api::page.page', 42]],
  ])('rejects contentTypes given as %s', (_label, contentTypes) => {
    expect(validate({ contentTypes })).toThrow('config.contentTypes must be an array');
  });

  it.each([
    ['zero', MIN_MAX_DEPTH - 1],
    ['above the ceiling', MAX_MAX_DEPTH + 1],
    ['a fraction', 2.5],
    ['a string', '3'],
    ['NaN', Number.NaN],
  ])('rejects maxDepth of %s', (_label, maxDepth) => {
    expect(validate({ maxDepth })).toThrow(
      `config.maxDepth must be an integer between ${MIN_MAX_DEPTH} and ${MAX_MAX_DEPTH}`
    );
  });

  it.each([
    ['an array', ['title']],
    ['an empty attribute name', { 'api::page.page': '' }],
    ['a non-string attribute', { 'api::page.page': 1 }],
  ])('rejects nameFields given as %s', (_label, nameFields) => {
    expect(validate({ nameFields })).toThrow('config.nameFields must map content type uids');
  });
});
