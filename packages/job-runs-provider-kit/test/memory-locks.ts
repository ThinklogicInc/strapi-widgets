import type { LockHandle, LockProvider } from '../src/contracts.js';

/**
 * A minimal in-memory lock backend shared by several providers (one per simulated app instance),
 * used to prove the lock suite can be passed. Not a provider: it lives in tests only.
 */
export interface MemoryLockBackend {
  /** Key → the token of the handle that holds it. */
  readonly held: Map<string, symbol>;
  /** Simulates the holder's connection dying: frees the key and fires `lost`. */
  breakConnection(handle: LockHandle): void;
}

interface MemoryHandle extends LockHandle {
  readonly token: symbol;
  readonly key: string;
  abort(): void;
}

export const createMemoryLockBackend = (): MemoryLockBackend => {
  const held = new Map<string, symbol>();
  return {
    held,
    breakConnection(handle) {
      const { token, key, abort } = handle as MemoryHandle;
      if (held.get(key) === token) {
        held.delete(key);
        abort();
      }
    },
  };
};

export const createMemoryLockProvider = (backend: MemoryLockBackend): LockProvider => {
  const mine = new Set<MemoryHandle>();
  return {
    capabilities: { releasedOnCrash: true },
    async tryAcquire(key) {
      if (backend.held.has(key)) return null;
      const token = Symbol(key);
      const controller = new AbortController();
      backend.held.set(key, token);
      const handle: MemoryHandle = {
        token,
        key,
        lost: controller.signal,
        abort: () => {
          mine.delete(handle);
          controller.abort(new Error(`lock ${key} lost`));
        },
        async release() {
          mine.delete(handle);
          if (backend.held.get(key) === token) backend.held.delete(key);
        },
      };
      mine.add(handle);
      return handle;
    },
    async keyCollisions() {
      return [];
    },
    async destroy() {
      for (const handle of [...mine]) await handle.release();
    },
  };
};
