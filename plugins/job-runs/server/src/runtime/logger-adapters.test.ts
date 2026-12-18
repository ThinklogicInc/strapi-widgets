import { createRequire } from 'node:module';

import pino from 'pino';
import { describe, expect, it } from 'vitest';

import { jobRunsPinoStream, jobRunsWinstonTransport } from './logger-adapters';
import { type RunScope, runInScope } from './run-context';
import type { RunLog } from './run-log';
import { createSanitizer } from './sanitize';

/** The parts of winston these tests use: job-runs has no winston of its own to take types from. */
interface WinstonLogger {
  error(message: unknown, meta?: object): void;
  warn(message: string, meta?: object): void;
  info(message: string, meta?: object): void;
  verbose(message: string, meta?: object): void;
  child(meta: object): WinstonLogger;
}
interface Winston {
  createLogger(options: { level: string; format: unknown; transports: unknown[] }): WinstonLogger;
  format: {
    combine(...formats: unknown[]): unknown;
    errors(options: { stack: boolean }): unknown;
    timestamp(): unknown;
    colorize(): unknown;
    json(): unknown;
  };
}

/** winston as Strapi ships it (strapi.log is winston), not a copy of our own. */
const winston = createRequire(
  createRequire(require.resolve('@strapi/strapi/package.json')).resolve(
    '@strapi/logger/package.json'
  )
)('winston') as Winston;

const scope = (captureStack = false) => {
  const written: unknown[][] = [];
  const run: RunScope = {
    runId: 'run-1',
    jobName: 'nightly-report',
    log: { write: (...args: unknown[]) => void written.push(args) } as unknown as RunLog,
    sanitizer: createSanitizer(),
    captureStack,
  };
  return { run, written };
};

/** pino writing to the job-runs stream and to a second destination, as an app would. */
const pinoLogger = (options: pino.LoggerOptions = {}, streamOptions = {}) => {
  const elsewhere: string[] = [];
  const logger = pino(
    { level: 'trace', ...options },
    pino.multistream([
      { level: 'trace', stream: { write: (line: string) => void elsewhere.push(line) } },
      { level: 'trace', stream: jobRunsPinoStream(streamOptions) },
    ])
  );
  return { logger, elsewhere };
};

describe('pino adapter (spec §8 item 3, v0.9.0)', () => {
  it("saves a line in the run that logged it, with pino's own keys left out and secrets removed", async () => {
    const { run, written } = scope();
    const { logger, elsewhere } = pinoLogger();
    await runInScope(run, async () => {
      logger.child({ worker: 'w1' }).warn({ attempt: 2, apiToken: 't' }, 'retrying');
      await new Promise((resolve) => setTimeout(resolve, 5)); // the run survives an await
      logger.info('second');
    });
    expect(written).toEqual([
      ['warn', 'retrying', { worker: 'w1', attempt: 2, apiToken: '[REDACTED]' }, 'host-logger'],
      ['info', 'second', null, 'host-logger'],
    ]);
    expect(elsewhere).toHaveLength(2); // the app's own destination still gets every line
  });

  it('maps pino levels, and does nothing outside a run', () => {
    const { run, written } = scope();
    const { logger } = pinoLogger();
    logger.error('outside any run');
    runInScope(run, () => {
      logger.trace('t');
      logger.debug('d');
      logger.fatal('f');
    });
    expect(written.map(([level, message]) => `${level}:${message}`)).toEqual([
      'debug:t',
      'debug:d',
      'error:f',
    ]);
  });

  it('reads level labels (formatters.level) and a custom messageKey', () => {
    const { run, written } = scope();
    const { logger } = pinoLogger(
      { messageKey: 'message', formatters: { level: (label) => ({ level: label }) } },
      { messageKey: 'message' }
    );
    runInScope(run, () => logger.warn({ id: 7 }, 'labelled'));
    expect(written).toEqual([['warn', 'labelled', { id: 7 }, 'host-logger']]);
  });

  it("cuts an error's stack unless the job set captureStack", () => {
    const { logger } = pinoLogger();
    const cut = scope(false);
    runInScope(cut.run, () => logger.error({ err: new Error('boom') }, 'failed'));
    const [, message, context] = cut.written[0] as [string, string, { err: object }];
    expect(message).toBe('failed');
    expect(context.err).toEqual({ type: 'Error', message: 'boom' });

    const kept = scope(true);
    runInScope(kept.run, () => logger.error({ err: new Error('boom') }, 'failed'));
    const [, , keptContext] = kept.written[0] as [string, string, { err: { stack: string } }];
    expect(keptContext.err.stack).toContain('logger-adapters.test.ts');
  });

  it('skips custom numeric levels and lines it cannot read, without throwing', () => {
    const { run, written } = scope();
    const stream = jobRunsPinoStream();
    runInScope(run, () => {
      stream.write('{"level":35,"msg":"custom"}\n');
      stream.write('not json\n');
      stream.write('[1,2]\n');
    });
    expect(written).toEqual([]);
  });
});

describe('winston adapter (spec §8 item 3, v0.9.0)', () => {
  const winstonLogger = () =>
    winston.createLogger({
      level: 'silly',
      format: winston.format.combine(
        winston.format.errors({ stack: true }),
        winston.format.timestamp(),
        winston.format.colorize(), // info.level gets colour codes; the plain level is still read
        winston.format.json()
      ),
      transports: [jobRunsWinstonTransport()],
    });

  it("saves a line in the run that logged it, with winston's own keys left out and secrets removed", async () => {
    const { run, written } = scope();
    const logger = winstonLogger();
    await runInScope(run, async () => {
      logger.child({ worker: 'w1' }).warn('retrying', { attempt: 2, password: 'p' });
      await new Promise((resolve) => setTimeout(resolve, 5));
      logger.verbose('fine detail');
    });
    expect(written).toEqual([
      ['warn', 'retrying', { worker: 'w1', attempt: 2, password: '[REDACTED]' }, 'host-logger'],
      ['debug', 'fine detail', null, 'host-logger'],
    ]);
  });

  it('does nothing outside a run', () => {
    const { written } = scope();
    winstonLogger().error('outside any run');
    expect(written).toEqual([]);
  });

  it("cuts an error's stack unless the job set captureStack", () => {
    const cut = scope(false);
    runInScope(cut.run, () => winstonLogger().error(new Error('boom')));
    const [level, message, context] = cut.written[0] as [string, string, unknown];
    expect([level, message, context]).toEqual(['error', 'boom', null]);

    const kept = scope(true);
    runInScope(kept.run, () => winstonLogger().error(new Error('boom')));
    const [, , keptContext] = kept.written[0] as [string, string, { stack: string }];
    expect(keptContext.stack).toContain('logger-adapters.test.ts');
  });
});
