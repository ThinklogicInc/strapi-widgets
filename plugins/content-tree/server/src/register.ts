import type { Core } from '@strapi/strapi';

const register = ({ strapi }: { strapi: Core.Strapi }) => {
  // Content types, routes, controllers and services are registered declaratively from index.ts.
  void strapi;
};

export default register;
