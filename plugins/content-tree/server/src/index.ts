/**
 * Application methods
 */
import bootstrap from './bootstrap';
/**
 * Plugin server methods
 */
import config from './config';
import contentTypes from './content-types';
import controllers from './controllers';
import destroy from './destroy';
import register from './register';
import routes from './routes';
import services from './services';

/**
 * Spelled out with `typeof` so the generated .d.ts can name every part. An inferred type would
 * point into pnpm's store (TS2742; ADR-0002, spike S1).
 */
interface ContentTreeServer {
  register: typeof register;
  bootstrap: typeof bootstrap;
  destroy: typeof destroy;
  config: typeof config;
  controllers: typeof controllers;
  routes: typeof routes;
  services: typeof services;
  contentTypes: typeof contentTypes;
  policies: Record<string, never>;
  middlewares: Record<string, never>;
}

const plugin: ContentTreeServer = {
  register,
  bootstrap,
  destroy,
  config,
  controllers,
  routes,
  services,
  contentTypes,
  policies: {},
  middlewares: {},
};

export default plugin;
