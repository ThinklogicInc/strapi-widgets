/**
 * Type-check fixture for base.json. `pnpm --filter @thinklogicinc/tsconfig typecheck` must pass.
 * Each `@ts-expect-error` proves a strict setting is on: if someone weakens base.json, the
 * expected error disappears and the type check fails ("Unused '@ts-expect-error' directive").
 */

// strict (noImplicitAny): an untyped parameter is rejected.
// @ts-expect-error parameter 'value' implicitly has an 'any' type
export const identity = (value) => value;

// noUncheckedIndexedAccess: indexing an array can return undefined.
const names: string[] = [];
// @ts-expect-error type 'string | undefined' is not assignable to type 'string'
export const first: string = names[0];

// strictNullChecks: null isn't assignable to string.
// @ts-expect-error type 'null' is not assignable to type 'string'
export const notNull: string = null;

// useUnknownInCatchVariables: the caught value is unknown, so it must be narrowed.
export const message = (run: () => void): string => {
  try {
    run();
    return 'ok';
  } catch (error) {
    // @ts-expect-error 'error' is of type 'unknown'
    return error.message;
  }
};

// noImplicitReturns: every code path must return.
// @ts-expect-error not all code paths return a value
export const sign = (n: number): string => {
  if (n > 0) {
    return 'positive';
  }
};

// Node types come from @types/node (types: ["node"]).
export const cwd: string = process.cwd();
