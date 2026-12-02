import admin from './admin';

/**
 * Only admin routes exist. Nothing the plugin stores is reachable on the Content API.
 */
const routes = {
  admin,
};

export default routes;
