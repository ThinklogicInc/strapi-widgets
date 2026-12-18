import type { LogEntry } from '@thinklogicinc/job-runs-provider-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOG_BATCH_DEFAULTS, LOG_LIMITS_DEFAULTS } from '../config';
import { capContext, capMessage, createRunLog, type RunLogOptions } from './run-log';

const make = (overrides: Partial<RunLogOptions> = {}) => {
  const saved: LogEntry[][] = [];
  const log = createRunLog({
    runId: 'run-1',
    minLogLevel: 'info',
    limits: LOG_LIMITS_DEFAULTS,
    batch: LOG_BATCH_DEFAULTS,
    append: async (entries) => {
      saved.push(entries);
      return true;
    },
    ...overrides,
  });
  return { log, saved };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('run log buffer (spec §8)', () => {
  it('caps a message by UTF-8 bytes without splitting a character', () => {
    expect(capMessage('short', 2048)).toBe('short');
    const capped = capMessage('é'.repeat(20), 11); // 2 bytes each; room for 4 + "…" (3 bytes)
    expect(capped).toBe('éééé…');
    expect(Buffer.byteLength(capped)).toBeLessThanOrEqual(11);
    expect(capMessage('😀😀😀', 9)).toBe('😀…'); // 4-byte characters are never cut in half
  });

  it('replaces a context over maxContextBytes with a marker, and an empty one with null', () => {
    expect(capContext({ a: 1 }, 256)).toEqual({ a: 1 });
    expect(capContext({}, 256)).toBeNull();
    expect(capContext(null, 256)).toBeNull();
    expect(capContext({ big: 'x'.repeat(300) }, 256)).toEqual({
      _jobRuns: { contextTooLarge: { bytes: 310, maxBytes: 256 } },
    });
  });

  it('flushes every intervalMs, and once more on close', async () => {
    vi.useFakeTimers();
    const { log, saved } = make({ batch: { intervalMs: 1000, size: 50 } });
    log.write('info', 'a', null, 'job');
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved.map((b) => b.length)).toEqual([1]);
    log.write('info', 'b', null, 'strapi');
    await log.close();
    expect(saved.map((b) => b.map((e) => [e.seq, e.source]))).toEqual([
      [[1, 'job']],
      [[2, 'strapi']],
    ]);
    await vi.advanceTimersByTimeAsync(5000); // the timer is stopped
    expect(saved).toHaveLength(2);
  });

  it('saves batches one at a time, in order, even when a save is slow', async () => {
    const order: number[] = [];
    let release = () => {};
    let firstStarted = () => {};
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const { log } = make({
      batch: { intervalMs: 60_000, size: 1 },
      append: async (entries) => {
        if (entries[0]?.seq === 1) {
          firstStarted();
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        order.push(entries[0]?.seq ?? 0);
        return true;
      },
    });
    log.write('info', 'a', null, 'job');
    log.write('info', 'b', null, 'job');
    const closing = log.close();
    await started;
    expect(order).toEqual([]); // the second batch waits for the first
    release();
    await closing;
    expect(order).toEqual([1, 2]);
  });

  it('counts the lines of a failed batch as dropped', async () => {
    const { log } = make({ append: async () => false });
    log.write('info', 'a', null, 'job');
    log.write('warn', 'b', null, 'job');
    await log.close();
    expect(log.dropped()).toBe(2);
  });

  it('ignores lines below minLogLevel without counting them', async () => {
    const { log, saved } = make({ minLogLevel: 'warn' });
    log.write('info', 'quiet', null, 'job');
    log.write('error', 'loud', null, 'job');
    await log.close();
    expect(saved.flat().map((e) => e.message)).toEqual(['loud']);
    expect(log.dropped()).toBe(0);
  });

  it('tells onLate once about lines written after close, and stores none of them', async () => {
    const onLate = vi.fn();
    const { log, saved } = make({ onLate });
    await log.close();
    log.write('info', 'late', null, 'job');
    log.write('info', 'later', null, 'job');
    await log.close(); // safe twice
    expect(onLate).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([]);
  });
});
