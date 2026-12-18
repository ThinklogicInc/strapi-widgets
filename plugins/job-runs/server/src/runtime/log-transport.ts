import { Writable } from 'node:stream';

import type { LogLevelName } from '../config';
import { currentScope } from './run-context';

/**
 * Marks a line that `ctx.log` already saved with its run (ADR-0010 B6, B28). The runner adds it
 * to the metadata it passes to `strapi.log`; winston copies it into `info`, and the transport
 * skips such lines. A symbol never shows in the host's log output.
 */
export const CAPTURED = Symbol.for('job-runs.captured');

/** Where winston keeps the plain level; `info.level` may carry terminal colours (spike S4). */
const LEVEL = Symbol.for('level');

/** winston's npm levels mapped to the plugin's four. Anything finer than info is `debug`. */
const LEVELS: Record<string, LogLevelName> = {
  error: 'error',
  warn: 'warn',
  info: 'info',
  http: 'debug',
  verbose: 'debug',
  debug: 'debug',
  silly: 'debug',
};

/** Keys winston and its formats add to `info`: not the caller's metadata. */
const WINSTON_KEYS = new Set(['level', 'message', 'timestamp', 'splat', 'label', 'ms']);

type Info = Record<string | symbol, unknown>;

const STACK_LINE = /^\s+at\s/;

/** Drops a stack trace from a message: everything from the first `    at …` line on. */
export const withoutStack = (message: string) => {
  const lines = message.split('\n');
  const first = lines.findIndex((line) => STACK_LINE.test(line));
  return first === -1 ? message : lines.slice(0, first).join('\n').trimEnd();
};

/**
 * Turns one winston `info` into a line for the current run (spec §8 item 4), or does nothing:
 * outside a run, for lines `ctx.log` already saved, and for levels it doesn't know. Never throws.
 */
export const captureInfo = (info: Info) => {
  const scope = currentScope();
  if (!scope || info[CAPTURED]) return;
  const raw = info[LEVEL] ?? info.level;
  const level = typeof raw === 'string' ? LEVELS[raw] : undefined;
  if (!level) return;

  let message = typeof info.message === 'string' ? info.message : String(info.message ?? '');
  if (!scope.captureStack) message = withoutStack(message);

  const meta: Record<string, unknown> = {};
  for (const key of Object.keys(info)) {
    if (WINSTON_KEYS.has(key)) continue;
    if (key === 'stack' && !scope.captureStack) continue;
    meta[key] = info[key];
  }
  scope.log.write(level, message, scope.sanitizer.record(meta), 'strapi');
};

/**
 * The `strapi.log` transport (spike S4): an object-mode `Writable` with a two-argument `log()`,
 * which winston recognises without the `winston-transport` package. It receives every line from
 * every logger user, so it returns at once outside a run.
 */
export const createLogTransport = () => {
  const handle = (info: Info) => {
    try {
      captureInfo(info);
    } catch {
      // Capturing must never break logging: a line that can't be captured is skipped.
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

export type LogTransport = ReturnType<typeof createLogTransport>;
