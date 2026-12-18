import { PERMISSION_ACTIONS } from '../permissions';

/** `plugin::job-runs.read` and `plugin::job-runs.trigger` (spec §11). */
const action = (uid: 'read' | 'trigger') => {
  const found = PERMISSION_ACTIONS.find((a) => a.uid === uid);
  if (!found) throw new Error(`job-runs: no permission action "${uid}"`);
  return `plugin::job-runs.${found.uid}`;
};

const withPermission = (uid: 'read' | 'trigger') => [
  'admin::isAuthenticatedAdmin',
  { name: 'admin::hasPermissions', config: { actions: [action(uid)] } },
];

/**
 * The admin API (spec §11): admin routes only, each behind an admin session and one of the
 * plugin's two permissions. Exported as data so the tests can check every route the same way.
 * Mounted under `/job-runs`. Internal to the plugin's admin pages; may change between versions.
 */
export const ROUTES = [
  { method: 'GET', path: '/jobs', handler: 'jobs.find', permission: 'read' },
  { method: 'GET', path: '/jobs/:name', handler: 'jobs.findOne', permission: 'read' },
  { method: 'GET', path: '/jobs/:name/runs', handler: 'jobs.runs', permission: 'read' },
  { method: 'GET', path: '/runs/:runId', handler: 'runs.findOne', permission: 'read' },
  { method: 'GET', path: '/runs/:runId/logs', handler: 'runs.logs', permission: 'read' },
  {
    method: 'POST',
    path: '/jobs/:name/trigger',
    handler: 'actions.trigger',
    permission: 'trigger',
  },
  {
    method: 'POST',
    path: '/maintenance/run',
    handler: 'actions.maintenance',
    permission: 'trigger',
  },
  { method: 'GET', path: '/settings', handler: 'settings.find', permission: 'read' },
] as const;

export default {
  type: 'admin',
  routes: ROUTES.map(({ method, path, handler, permission }) => ({
    method,
    path,
    handler,
    config: { policies: withPermission(permission) },
  })),
};
