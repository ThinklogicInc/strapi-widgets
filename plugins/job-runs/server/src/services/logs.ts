import type { Core } from '@strapi/strapi';

import { createLogTransport, type LogTransport } from '../runtime/log-transport';

export interface LogCapture {
  /** Adds the transport to `strapi.log` (bootstrap). Safe to call twice. */
  start(): void;
  /** Removes it (destroy). */
  stop(): void;
}

/** Minimal shape of winston's logger: Strapi's `strapi.log` (spike S4). */
interface WinstonLike {
  add(transport: unknown): unknown;
  remove(transport: unknown): unknown;
}

/**
 * Captures `strapi.log` lines written during a run into that run's logs (spec §8 item 4), through
 * one transport added in bootstrap and removed in destroy.
 */
const logs = ({ strapi }: { strapi: Core.Strapi }): LogCapture => {
  let transport: LogTransport | null = null;
  const logger = () => strapi.log as unknown as WinstonLike;

  return {
    start() {
      if (transport) return;
      transport = createLogTransport();
      logger().add(transport);
    },
    stop() {
      if (!transport) return;
      logger().remove(transport);
      transport = null;
    },
  };
};

export default logs;
