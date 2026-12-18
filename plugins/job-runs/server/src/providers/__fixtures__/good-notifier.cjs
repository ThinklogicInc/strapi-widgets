// A notifier package for notifiers.test.ts: rejects options without a token, and (carelessly)
// repeats the options in its error message, to prove the plugin hides them.
module.exports = {
  validateOptions(raw) {
    if (!raw || typeof raw.token !== 'string') {
      throw new Error(`bad options ${JSON.stringify(raw)}`);
    }
    if (raw.token === 'reject-me-please') throw new Error(`token ${raw.token} is revoked`);
    return { token: raw.token, validated: true };
  },
  init(options, deps) {
    return {
      options,
      name: deps.notifierName,
      sent: [],
      async send(notification) {
        this.sent.push(notification.id);
      },
      async destroy() {
        this.destroyed = true;
      },
    };
  },
};
