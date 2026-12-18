import assert from 'node:assert/strict';

/**
 * The test functions a conformance suite registers its tests with. Pass your test framework's own
 * (Vitest or Jest): `{ describe, it, beforeEach, afterEach }`. Assertions use `node:assert`, so the
 * suites add no test dependency to your provider.
 */
export interface TestApi {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => Promise<void> | void, timeout?: number): void;
  beforeEach(fn: () => Promise<void> | void): void;
  afterEach(fn: () => Promise<void> | void): void;
}

/**
 * Called before every test. Return a store with **no data in it** (for example, after truncating
 * its tables), and optionally a `cleanup` that runs after the test.
 */
export type StoreFactory<TStore> = () => Promise<{
  store: TStore;
  cleanup?: () => Promise<void>;
}>;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
let counter = 0;

/**
 * A run ID for tests: 26 Crockford base-32 characters like a ULID, increasing with every call so
 * tests can rely on their order. Not a real ULID generator (the plugin has its own).
 */
export const testRunId = (): string => {
  counter += 1;
  let time = Date.now();
  let timePart = '';
  for (let i = 0; i < 10; i += 1) {
    timePart = CROCKFORD.charAt(time % 32) + timePart;
    time = Math.floor(time / 32);
  }
  let seq = counter;
  let seqPart = '';
  for (let i = 0; i < 16; i += 1) {
    seqPart = CROCKFORD.charAt(seq % 32) + seqPart;
    seq = Math.floor(seq / 32);
  }
  return timePart + seqPart;
};

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Some databases store datetimes to the second, so compare to that precision. */
export const assertSameInstant = (actual: unknown, expected: Date, what: string) => {
  assert.ok(actual instanceof Date, `${what} should be a Date, got ${String(actual)}`);
  assert.ok(
    Math.abs(actual.getTime() - expected.getTime()) < 1000,
    `${what}: expected about ${expected.toISOString()}, got ${actual.toISOString()}`
  );
};

/** The store's clock may differ a little from the test's; allow a minute either way. */
export const assertRecent = (actual: unknown, what: string) => {
  assert.ok(actual instanceof Date, `${what} should be a Date, got ${String(actual)}`);
  assert.ok(
    Math.abs(actual.getTime() - Date.now()) < 60_000,
    `${what} should be close to now, got ${actual.toISOString()}`
  );
};

/** Runs `fn` against a fresh store, then the factory's cleanup, whatever happens. */
export const withFreshStore = <TStore>(
  test: TestApi,
  factory: StoreFactory<TStore>
): (() => TStore) => {
  let current: { store: TStore; cleanup?: () => Promise<void> } | undefined;
  test.beforeEach(async () => {
    current = await factory();
  });
  test.afterEach(async () => {
    await current?.cleanup?.();
    current = undefined;
  });
  return () => {
    if (!current) {
      throw new Error('the store factory has not run (call the suite inside your test file)');
    }
    return current.store;
  };
};
