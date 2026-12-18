import { afterEach, describe, expect, it, vi } from 'vitest';

import { CAPTURED, captureInfo, createLogTransport, withoutStack } from './log-transport';
import { type RunScope, runInScope } from './run-context';
import type { RunLog } from './run-log';
import { createSanitizer } from './sanitize';

const LEVEL = Symbol.for('level');

/** A run scope whose log keeps what it's given. */
const scope = (captureStack = false) => {
  const written: unknown[][] = [];
  const log = {
    write: (...args: unknown[]) => void written.push(args),
  } as unknown as RunLog;
  const run: RunScope = {
    runId: 'run-1',
    jobName: 'nightly-report',
    log,
    sanitizer: createSanitizer(),
    captureStack,
  };
  return { run, written };
};

/** What winston hands a transport: colours in `level`, the plain level under a symbol. */
const info = (level: string, message: unknown, meta: Record<string | symbol, unknown> = {}) => ({
  ...meta,
  level: `\u001b[32m${level}\u001b[39m`,
  [LEVEL]: level,
  message,
  timestamp: '2026-12-01T10:00:00.000Z',
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('strapi.log transport (spec §8 item 4, spike S4)', () => {
  it('captures a line inside a run, with its plain level and metadata, as source strapi', () => {
    const { run, written } = scope();
    runInScope(run, () => captureInfo(info('warn', 'disk almost full', { disk: '/data' })));
    expect(written).toEqual([['warn', 'disk almost full', { disk: '/data' }, 'strapi']]);
  });

  it('ignores lines outside any run', () => {
    const { written } = scope();
    captureInfo(info('info', 'nobody is running'));
    expect(written).toEqual([]);
  });

  it('skips lines that ctx.log already saved', () => {
    const { run, written } = scope();
    runInScope(run, () => captureInfo(info('info', 'from ctx.log', { [CAPTURED]: true })));
    expect(written).toEqual([]);
  });

  it("maps winston's finer levels to debug, and skips unknown levels", () => {
    const { run, written } = scope();
    runInScope(run, () => {
      for (const level of ['http', 'verbose', 'silly', 'error', 'custom']) {
        captureInfo(info(level, level));
      }
    });
    expect(written.map(([level, message]) => `${level}:${message}`)).toEqual([
      'debug:http',
      'debug:verbose',
      'debug:silly',
      'error:error',
    ]);
  });

  it('removes sensitive metadata, and stack traces unless the job set captureStack', () => {
    const error = new Error('boom');
    const message = String(error.stack);
    const plain = scope();
    runInScope(plain.run, () =>
      captureInfo(info('error', message, { stack: message, apiKey: 'k-123', attempt: 2 }))
    );
    expect(plain.written).toEqual([
      ['error', 'Error: boom', { apiKey: '[REDACTED]', attempt: 2 }, 'strapi'],
    ]);

    const withStack = scope(true);
    runInScope(withStack.run, () => captureInfo(info('error', message, { stack: message })));
    expect(withStack.written[0]?.[1]).toBe(message);
    expect(withStack.written[0]?.[2]).toEqual({ stack: message });
  });

  it('cuts a stack trace from the first "at" line', () => {
    expect(withoutStack('Error: x\n    at a (file.js:1:1)\n    at b')).toBe('Error: x');
    expect(withoutStack('two\nlines')).toBe('two\nlines');
  });

  it('works as a winston transport: log(info, callback) and write() both capture, and never throw', async () => {
    const { run, written } = scope();
    const transport = createLogTransport();
    expect(transport.log.length).toBe(2); // how winston tells a modern transport (S4)
    const done = vi.fn();
    runInScope(run, () => transport.log(info('info', 'via log'), done));
    expect(done).toHaveBeenCalledOnce();
    await new Promise<void>((resolve) =>
      runInScope(run, () => transport.write(info('info', 'via write'), () => resolve()))
    );
    expect(written.map(([, message]) => message)).toEqual(['via log', 'via write']);

    const broken = {
      ...run,
      log: {
        write: () => {
          throw new Error('broken');
        },
      } as unknown as RunLog,
    };
    expect(() =>
      runInScope(broken, () => transport.log(info('info', 'x'), () => {}))
    ).not.toThrow();
  });
});
