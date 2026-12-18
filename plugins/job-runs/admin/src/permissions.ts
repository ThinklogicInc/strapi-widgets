/** The admin permissions the UI checks (registered by the server; spec §11). */
export const PERMISSIONS = {
  read: [{ action: 'plugin::job-runs.read', subject: null }],
  trigger: [{ action: 'plugin::job-runs.trigger', subject: null }],
};
