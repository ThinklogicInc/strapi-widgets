import admin from './admin';

/** Admin routes only: nothing job-runs stores is reachable on the Content API (spec §11). */
const routes = { admin };

export default routes;
