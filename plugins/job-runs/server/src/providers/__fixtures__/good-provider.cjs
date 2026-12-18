// A provider package for resolve.test.ts: returns a minimal log store.
module.exports = {
  init(options, deps) {
    return {
      capabilities: { scope: 'shared', nativeTtl: true },
      options,
      hasLog: typeof deps.log.info === 'function',
      append: async () => {},
      query: async () => ({ items: [], nextCursor: null }),
      deleteByRunIds: async () => {},
    };
  },
};
