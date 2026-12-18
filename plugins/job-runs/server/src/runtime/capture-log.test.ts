import { describe, expect, it } from 'vitest';

import { captureLog } from './capture-log';
import { type RunScope, runInScope } from './run-context';
import type { RunLog } from './run-log';
import { createSanitizer } from './sanitize';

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

describe('captureLog (spec §8 item 3)', () => {
  it('saves a host-logger line in the current run, with sensitive context removed', () => {
    const { run, written } = scope();
    const taken = runInScope(run, () => captureLog('warn', 'retrying', { attempt: 2, token: 't' }));
    expect(taken).toBe(true);
    expect(written).toEqual([
      ['warn', 'retrying', { attempt: 2, token: '[REDACTED]' }, 'host-logger'],
    ]);
  });

  it('does nothing outside a run', () => {
    expect(captureLog('info', 'nobody is running')).toBe(false);
  });

  it("maps other loggers' level names, and skips unknown ones", () => {
    const { run, written } = scope();
    runInScope(run, () => {
      for (const level of ['trace', 'FATAL', 'warning', 'verbose', 'notice']) {
        captureLog(level, level);
      }
    });
    expect(written.map(([level, message]) => `${level}:${message}`)).toEqual([
      'debug:trace',
      'error:FATAL',
      'warn:warning',
      'debug:verbose',
    ]);
  });

  it('cuts the stack of an error inside the context ({ err }), unless the job set captureStack', () => {
    const err = {
      type: 'Error',
      message: 'boom',
      stack: 'Error: boom\n    at job (/srv/app/job.js:1:1)',
    };
    const plain = scope();
    runInScope(plain.run, () => captureLog('error', 'failed', { err, attempt: 1 }));
    expect(plain.written[0]?.[2]).toEqual({ err: { type: 'Error', message: 'boom' }, attempt: 1 });
    expect(err.stack).toContain('job.js'); // the caller's object isn't changed

    const withStack = scope(true);
    runInScope(withStack.run, () => captureLog('error', 'failed', { err }));
    expect(withStack.written[0]?.[2]).toEqual({ err });
  });

  it('takes an Error, cutting its stack unless the job set captureStack', () => {
    const error = new Error('boom');
    const plain = scope();
    runInScope(plain.run, () => captureLog('error', error, { stack: error.stack }));
    // Only the stack was given, and it's cut: no context is saved (v0.9.0; it was `{}` before).
    expect(plain.written[0]?.slice(1, 3)).toEqual(['Error: boom', null]);

    const withStack = scope(true);
    runInScope(withStack.run, () => captureLog('error', error));
    expect(withStack.written[0]?.[1]).toBe(error.stack);
  });

  it('never throws, even when the run log does', () => {
    const { run } = scope();
    const broken = {
      ...run,
      log: {
        write: () => {
          throw new Error('broken');
        },
      } as unknown as RunLog,
    };
    expect(runInScope(broken, () => captureLog('info', 'x'))).toBe(false);
    expect(captureLog(42 as unknown as string, 'x')).toBe(false);
  });
});
