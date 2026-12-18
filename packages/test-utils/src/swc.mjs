import { posix, win32 } from 'node:path';

/**
 * Windows only: some workstations reject @swc/core's default native-binding cache under
 * %LOCALAPPDATA% (an ACL check), which breaks `strapi build` and `strapi develop`. A short folder
 * at the repository root avoids it and stays under the Windows path length limit. Carried over
 * from content-tree's playground scripts until spike S11 shows it's no longer needed. A value
 * that's already set wins; other platforms keep SWC's default.
 */
export const withSwcCache = (env, repoRoot, platform = process.platform) => {
  if (platform !== 'win32' || env.SWC_NATIVE_BINDING_CACHE) {
    return env;
  }
  const { join } = platform === 'win32' ? win32 : posix;
  return { ...env, SWC_NATIVE_BINDING_CACHE: join(repoRoot, '.swc-cache') };
};
