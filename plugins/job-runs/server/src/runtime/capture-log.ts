import type { LogLevelName } from '../config';
import { withoutStack } from './log-transport';
import { currentScope } from './run-context';

/**
 * Level names `captureLog` accepts: the plugin's four, plus the common names other loggers use
 * (pino's `trace` and `fatal`, winston's `http`, `verbose` and `silly`).
 */
const LEVELS: Record<string, LogLevelName> = {
  trace: 'debug',
  debug: 'debug',
  verbose: 'debug',
  silly: 'debug',
  http: 'debug',
  info: 'info',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
  fatal: 'error',
};

/**
 * Feeds a line from the host's own logger into the current run's logs (spec §8 item 3), for
 * loggers other than `strapi.log` (which is captured already). Outside a run, or for a level it
 * doesn't know, it does nothing. It never throws, so it's safe inside any logger. Returns whether
 * the line was taken.
 *
 *   import { captureLog } from "@thinklogicinc/strapi-plugin-job-runs/strapi-server"
 *   captureLog("warn", "retrying", { attempt: 2 })
 */
export const captureLog = (
  level: string,
  message: unknown,
  context?: Record<string, unknown> | null
): boolean => {
  try {
    const scope = currentScope();
    const mapped = typeof level === 'string' ? LEVELS[level.toLowerCase()] : undefined;
    if (!scope || !mapped) return false;
    let text =
      message instanceof Error ? String(message.stack ?? message.message) : String(message ?? '');
    if (!scope.captureStack) text = withoutStack(text);
    const meta =
      context && typeof context === 'object' && !Array.isArray(context) ? { ...context } : null;
    if (meta && !scope.captureStack) {
      delete meta.stack;
      // An error in the context ({ err }, as pino serializes it) keeps its stack one level down.
      for (const [key, value] of Object.entries(meta)) {
        if (value && typeof value === 'object' && !Array.isArray(value) && 'stack' in value) {
          const { stack: _stack, ...rest } = value as Record<string, unknown>;
          meta[key] = rest;
        }
      }
    }
    // Nothing left (or only a stack that was cut): saved as no context, like a call without one.
    const saved = meta && Object.keys(meta).length > 0 ? scope.sanitizer.record(meta) : null;
    scope.log.write(mapped, text, saved, 'host-logger');
    return true;
  } catch {
    return false;
  }
};
