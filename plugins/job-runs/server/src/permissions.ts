/**
 * Admin permissions (spec §11), shown under Settings → Roles → Plugins → Job Runs. Registered in
 * bootstrap. The routes and UI that use them arrive in v0.6.0 to v0.8.0.
 */
export const PERMISSION_ACTIONS = [
  { section: 'plugins', displayName: 'Read job runs', uid: 'read', pluginName: 'job-runs' },
  {
    section: 'plugins',
    displayName: 'Trigger jobs and maintenance',
    uid: 'trigger',
    pluginName: 'job-runs',
  },
] as const;
