/**
 * A promise-based mutex. Work passed to `run` executes one at a time, in call order, and a
 * failure in one task does not block the next.
 */
export interface Mutex {
  run<T>(task: () => Promise<T>): Promise<T>;
}

export const createMutex = (): Mutex => {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const result = tail.then(task, task);
      tail = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  };
};

/**
 * Serializes tree changes inside this Strapi process. Use it only through `runTreeChange`
 * (tree-change.ts), which also takes the database lock that serializes changes across instances.
 */
export const treeLock = createMutex();
