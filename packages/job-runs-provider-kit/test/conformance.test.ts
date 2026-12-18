import { afterEach, beforeEach, describe, it } from 'vitest';

import {
  describeLockProviderContract,
  describeLogStoreContract,
  describeRunStoreContract,
} from '../src/conformance/index.js';
import { createMemoryLockBackend, createMemoryLockProvider } from './memory-locks.js';
import { createMemoryLogStore, createMemoryRunStore } from './memory-stores.js';

const test = { describe, it, beforeEach, afterEach };

describe('the conformance suites can be passed (in-memory reference stores)', () => {
  describeRunStoreContract(test, async () => ({ store: createMemoryRunStore() }));
  describeLogStoreContract(test, async () => ({ store: createMemoryLogStore() }));
});

describe('the lock suite can be passed (in-memory reference lock)', () => {
  let backend = createMemoryLockBackend();
  describeLockProviderContract(
    test,
    async () => {
      backend = createMemoryLockBackend();
      return {
        first: createMemoryLockProvider(backend),
        second: createMemoryLockProvider(backend),
      };
    },
    { breakConnection: async ({ handle }) => backend.breakConnection(handle), lostWithinMs: 500 }
  );
});
