import { Writable } from 'node:stream';

import { captureLog } from './capture-log';
import { currentScope } from './run-context';

/**
 * The host logger adapters (spec §8 item 3, v0.9.0): small bridges from the host app's own pino
 * or winston logger to `captureLog`, so their lines are saved with the run that logged them
 * (`source: "host-logger"`). Neither imports its logger: they only use the shapes the loggers
 * write to (pino: an object with `write(line)`; winston: an object-mode `Writable` with `log()`,
 * spike S4), so the plugin needs no dependency on either. Both return at once outside a run, and
 * never throw into the logger.
 */

/** pino's numeric levels; a `formatters.level` label is read as a name instead. */
const PINO_LEVELS: Record<number, string> = {
  10: 'trace',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};

/** The context to save: `null` when nothing is left, as for `captureLog(level, message)`. */
const orNull = (context: Record<string, unknown>) =>
  Object.keys(context).length > 0 ? context : null;

/** Keys pino adds to every line: not the caller's context. */
const PINO_KEYS = ['level', 'time', 'pid', 'hostname'];

export interface PinoStreamOptions {
  /** pino's `messageKey`, if the logger sets one. Default `"msg"`. */
  messageKey?: string;
}

/**
 * A pino destination: pass it to `pino(options, stream)`, or add it with `pino.multistream`
 * beside your usual destination. Not for `pino.transport()`: transports run in a worker thread,
 * where no run is in scope.
 */
export const jobRunsPinoStream = ({ messageKey = 'msg' }: PinoStreamOptions = {}) => ({
  write(line: string) {
    try {
      // pino writes every line of the app here: only a line logged inside a run is parsed.
      if (!currentScope()) return;
      const entry = JSON.parse(String(line)) as Record<string, unknown>;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const level =
        typeof entry.level === 'number' ? PINO_LEVELS[entry.level] : String(entry.level ?? '');
      if (!level) return; // a custom numeric level: skipped, as captureLog skips unknown names
      const context: Record<string, unknown> = { ...entry };
      for (const key of [...PINO_KEYS, messageKey]) delete context[key];
      captureLog(level, entry[messageKey] ?? '', orNull(context));
    } catch {
      // A line that can't be read is skipped: capturing must never break logging.
    }
  },
});

/** Where winston keeps the plain level; `info.level` may carry terminal colours (spike S4). */
const LEVEL = Symbol.for('level');

/** Keys winston and its formats add to `info`: not the caller's context. */
const WINSTON_KEYS = new Set(['level', 'message', 'timestamp', 'splat', 'label', 'ms']);

type Info = Record<string | symbol, unknown>;

/**
 * A winston transport for the host's own logger: `logger.add(jobRunsWinstonTransport())`. Not
 * needed for `strapi.log`, which the plugin captures already.
 */
export const jobRunsWinstonTransport = () => {
  const handle = (info: Info) => {
    try {
      if (!currentScope() || !info || typeof info !== 'object') return;
      const context: Record<string, unknown> = {};
      for (const key of Object.keys(info)) {
        if (!WINSTON_KEYS.has(key)) context[key] = info[key];
      }
      captureLog(String(info[LEVEL] ?? info.level ?? ''), info.message ?? '', orNull(context));
    } catch {
      // Capturing must never break logging.
    }
  };
  const transport = new Writable({
    objectMode: true,
    write(info: Info, _encoding, callback) {
      handle(info);
      callback();
    },
  });
  return Object.assign(transport, {
    log(info: Info, callback: () => void) {
      handle(info);
      callback();
    },
  });
};
