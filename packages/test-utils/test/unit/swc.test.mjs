import { describe, expect, it } from 'vitest';
import { withSwcCache } from '../../src/swc.mjs';

describe('withSwcCache', () => {
  it('points SWC at a short folder in the repository on Windows', () => {
    expect(withSwcCache({ A: '1' }, 'C:\\src\\repo', 'win32')).toEqual({
      A: '1',
      SWC_NATIVE_BINDING_CACHE: 'C:\\src\\repo\\.swc-cache',
    });
  });

  it('keeps a value that is already set', () => {
    const env = { SWC_NATIVE_BINDING_CACHE: 'D:\\cache' };
    expect(withSwcCache(env, 'C:\\src\\repo', 'win32')).toBe(env);
  });

  it('changes nothing on other platforms', () => {
    const env = { A: '1' };
    expect(withSwcCache(env, '/src/repo', 'darwin')).toBe(env);
    expect(withSwcCache(env, '/src/repo', 'linux')).toBe(env);
  });
});
