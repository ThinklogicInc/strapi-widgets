# @thinklogicinc/tsconfig

Shared, strict TypeScript settings for the workspace's own packages (`packages/*`, scripts, tests). Dev-only and private: it's never published, and published plugins never depend on it at runtime.

```json
{
  "extends": "@thinklogicinc/tsconfig/base.json",
  "compilerOptions": { "outDir": "dist" },
  "include": ["src"]
}
```

Add `"@thinklogicinc/tsconfig": "workspace:*"` to the package's `devDependencies`.

## What `base.json` sets

- Node 24, ES2023, `module` and `moduleResolution` `NodeNext`
- `strict`, plus `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch` and `useUnknownInCatchVariables`
- `isolatedModules`, `skipLibCheck`, declarations and source maps

`test/fixture.ts` proves each strict setting is on: `pnpm --filter @thinklogicinc/tsconfig typecheck` fails if `base.json` is weakened.

## Strapi plugins

Plugins don't extend `base.json`. Their `admin/` and `server/` folders extend `@strapi/typescript-utils/tsconfigs/admin` and `/server`, which `@strapi/sdk-plugin` expects, with `strict: true` added (spike S1). A shared Strapi preset can be added here when the first plugin joins the workspace (job-runs v0.1.0, content-tree in M3).

## TypeScript version

The catalog pins the TypeScript version that `@strapi/sdk-plugin` and `@strapi/typescript-utils` pin (5.9.3 for Strapi 5.60), so type checks and plugin builds use the same compiler. It's raised together with the dev Strapi version.
