/**
 * Conformance suites for job-runs providers (ADR-0009). Run the matching suite against a real
 * backend in your provider's tests.
 */
export { type StoreFactory, type TestApi, testRunId } from './harness.js';
export {
  describeLockProviderContract,
  type LockContractOptions,
  type LockFactory,
  testLockKey,
} from './lock-provider.js';
export { describeLogStoreContract } from './log-store.js';
export {
  describeNotifierContract,
  type NotifierContractOptions,
  type NotifierFactory,
  testNotification,
} from './notifier.js';
export { describeRunStoreContract } from './run-store.js';
