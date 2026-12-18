// A lock provider package for lock.test.ts: reports every pair of keys as colliding.
module.exports = {
  init(options) {
    return {
      capabilities: { releasedOnCrash: true },
      options,
      destroyed: false,
      tryAcquire: async () => ({ lost: new AbortController().signal, release: async () => {} }),
      keyCollisions: async (keys) => (keys.length >= 2 ? [keys.slice(0, 2)] : []),
      async destroy() {
        this.destroyed = true;
      },
    };
  },
};
