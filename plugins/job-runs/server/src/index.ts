import bootstrap from './bootstrap';
import config from './config';
import controllers from './controllers';
import destroy from './destroy';
import register from './register';
import routes from './routes';
import services from './services';

export type {
  JobContext,
  JobDefinition,
  JobRegistry,
  JobRunEvent,
  JobRunEventData,
  JobRunEventType,
  JobRunner,
  LogLevel,
  NotStartedReason,
  RunOutcome,
  RunResult,
  RunStatus,
  RunTrigger,
  StartOptions,
  StartResult,
} from './jobs/types';
/** Feeds a line from the host's own logger into the current run's logs (spec §8). */
export { captureLog } from './runtime/capture-log';
/** Host logger adapters for pino and winston (spec §8 item 3); no dependency on either logger. */
export type { PinoStreamOptions } from './runtime/logger-adapters';
export { jobRunsPinoStream, jobRunsWinstonTransport } from './runtime/logger-adapters';
export type { CurrentRun } from './runtime/run-context';
/** The job run the calling code belongs to, or `null` outside any run (spec §8). */
export { getCurrentRun } from './runtime/run-context';

/**
 * The server side of the plugin. Its tables are raw models registered in `register()` (spec §4),
 * not content types. Services: `registry`, `runner` and `scheduler` (spec §5, §6, §9; the public types are
 * exported above), `stores` and `lock` (spec §3, §7). Run events go out on `strapi.eventHub` (spec §19.2). No routes yet, and never any Content API (public) routes (spec §11).
 *
 * Spelled out with `typeof` so the generated .d.ts can name every part (TS2742 under pnpm;
 * ADR-0002, spike S1).
 */
interface JobRunsServer {
  register: typeof register;
  bootstrap: typeof bootstrap;
  destroy: typeof destroy;
  config: typeof config;
  controllers: typeof controllers;
  routes: typeof routes;
  services: typeof services;
}

const plugin: JobRunsServer = {
  register,
  bootstrap,
  destroy,
  config,
  controllers,
  routes,
  services,
};

export default plugin;
