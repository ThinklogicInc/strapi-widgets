import type { LogEntry } from '@thinklogicinc/job-runs-provider-kit';

import { LOG_LEVELS, type LogBatch, type LogLevelName, type LogLimits } from '../config';

export type LogSource = LogEntry['source'];

export interface RunLogOptions {
  runId: string;
  minLogLevel: LogLevelName;
  limits: LogLimits;
  batch: LogBatch;
  /**
   * Saves one batch, best-effort: resolves `true` when it was saved in time, `false` after the
   * failure was logged. Never rejects. A `false` counts the batch's lines as dropped.
   */
  append(entries: LogEntry[]): Promise<boolean>;
  /** Called once, for the first line written after `close()`. */
  onLate?(): void;
}

export interface RunLog {
  /**
   * Adds a line to the run's copy of its logs (spec §8): below `minLogLevel` it's ignored; past
   * `maxEntriesPerRun` it's dropped and counted; the message and context are capped. `context`
   * must already have its sensitive values removed. Never throws.
   */
  write(
    level: LogLevelName,
    message: string,
    context: Record<string, unknown> | null,
    source: LogSource
  ): void;
  /** Saves what's buffered now. Batches are saved one after another, in `seq` order. */
  flush(): Promise<void>;
  /** Final flush. Lines written afterwards aren't stored (`onLate` is told once). */
  close(): Promise<void>;
  /** Lines not stored: over `maxEntriesPerRun`, or in a batch that failed. */
  dropped(): number;
}

const ELLIPSIS = '…';
const ELLIPSIS_BYTES = Buffer.byteLength(ELLIPSIS, 'utf8');

/**
 * Cuts `text` to at most `maxBytes` UTF-8 bytes, ending with "…", without splitting a character.
 */
export const capMessage = (text: string, maxBytes: number) => {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const cut = Buffer.from(text, 'utf8')
    .subarray(0, maxBytes - ELLIPSIS_BYTES)
    .toString('utf8')
    .replace(/�+$/, ''); // a character cut in half decodes as U+FFFD
  return cut + ELLIPSIS;
};

/**
 * A context larger than `maxBytes` once serialised is replaced by a marker, like `data`
 * (ADR-0010 B16): `{ _jobRuns: { contextTooLarge: { bytes, maxBytes } } }`.
 */
export const capContext = (
  context: Record<string, unknown> | null,
  maxBytes: number
): Record<string, unknown> | null => {
  if (context === null || Object.keys(context).length === 0) return null;
  const bytes = Buffer.byteLength(JSON.stringify(context), 'utf8');
  return bytes <= maxBytes ? context : { _jobRuns: { contextTooLarge: { bytes, maxBytes } } };
};

/**
 * One run's buffer of log lines (spec §8 items 5–8): numbered from 1 by `seq`, saved through the
 * log store every `batch.intervalMs` or `batch.size` lines, and once more at the end of the run.
 */
export const createRunLog = (options: RunLogOptions): RunLog => {
  const { runId, limits, batch } = options;
  const minRank = LOG_LEVELS.indexOf(options.minLogLevel);
  let buffer: LogEntry[] = [];
  let nextSeq = 1;
  let accepted = 0;
  let dropped = 0;
  let closed = false;
  let toldLate = false;
  /** The chain of saves, so batches are written one at a time and in order. */
  let saving: Promise<void> = Promise.resolve();

  const flush = () => {
    if (buffer.length === 0) return saving;
    const entries = buffer;
    buffer = [];
    saving = saving.then(async () => {
      if (!(await options.append(entries))) dropped += entries.length;
    });
    return saving;
  };

  const timer = setInterval(() => void flush(), batch.intervalMs);
  timer.unref?.();

  return {
    write(level, message, context, source) {
      if (closed) {
        if (!toldLate) {
          toldLate = true;
          options.onLate?.();
        }
        return;
      }
      if (LOG_LEVELS.indexOf(level) < minRank) return;
      if (accepted >= limits.maxEntriesPerRun) {
        dropped += 1;
        return;
      }
      accepted += 1;
      buffer.push({
        runId,
        seq: nextSeq++,
        timestamp: new Date(),
        level,
        message: capMessage(String(message), limits.maxMessageBytes),
        context: capContext(context, limits.maxContextBytes),
        source,
      });
      if (buffer.length >= batch.size) void flush();
    },

    flush,

    async close() {
      if (closed) return saving;
      closed = true;
      clearInterval(timer);
      return flush();
    },

    dropped: () => dropped,
  };
};
