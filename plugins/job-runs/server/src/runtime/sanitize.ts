import type { RedactFunction } from '../config';

/**
 * Sensitive-value removal for a run's `data` and `error` and for log context (spec §13 A09).
 *
 * - **Keys match by containment,** ignoring case, `-` and `_`: `token` also removes `accessToken`
 *   and `X-Refresh-Token`. Some harmless keys are removed too (`tokenCount`); that's the safe side.
 * - The host's `redact(value, path)` then sees every remaining leaf (string, number, boolean). If
 *   it throws, the leaf is removed: a broken redact function never lets a value through.
 * - The result is plain JSON: dates become ISO strings, `bigint` a string, functions and symbols
 *   are dropped, and cycles and very deep nesting are replaced by markers.
 */
export const BUILT_IN_REDACT_KEYS = [
  'password',
  'secret',
  'token',
  'authorization',
  'cookie',
  'apikey',
  'api_key',
  'api-key',
];

export const REDACTED = '[REDACTED]';
const CIRCULAR = '[Circular]';
const TOO_DEEP = '[Too deep]';
const MAX_DEPTH = 20;
const MAX_ERROR_MESSAGE = 2048;
const MAX_ERROR_NAME = 200;
const MAX_STACK = 16_384;

export interface SafeErrorValue {
  name: string;
  message: string;
  stack?: string;
}

export interface SanitizeOptions {
  redactKeys?: string[];
  redact?: RedactFunction;
}

const normalizeKey = (key: string) => key.toLowerCase().replace(/[-_]/g, '');

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export const createSanitizer = ({ redactKeys = [], redact }: SanitizeOptions = {}) => {
  const needles = [...new Set([...BUILT_IN_REDACT_KEYS, ...redactKeys].map(normalizeKey))].filter(
    (needle) => needle !== ''
  );
  const isSensitiveKey = (key: string) => {
    const normalized = normalizeKey(key);
    return needles.some((needle) => normalized.includes(needle));
  };

  const leaf = (value: unknown, path: string[]) => {
    if (!redact) return value;
    try {
      return redact(value, [...path]);
    } catch {
      return REDACTED;
    }
  };

  const visit = (value: unknown, path: string[], ancestors: object[]): unknown => {
    switch (typeof value) {
      case 'string':
      case 'boolean':
        return leaf(value, path);
      case 'number':
        return Number.isFinite(value) ? leaf(value, path) : null;
      case 'bigint':
        return leaf(value.toString(), path);
      case 'undefined':
      case 'function':
      case 'symbol':
        return undefined;
    }
    if (value === null) return null;
    const object = value as object;
    if (ancestors.includes(object)) return CIRCULAR;
    if (ancestors.length >= MAX_DEPTH) return TOO_DEEP;

    if (object instanceof Date) {
      return Number.isNaN(object.getTime()) ? null : leaf(object.toISOString(), path);
    }
    if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) {
      return `[binary, ${object.byteLength} bytes]`;
    }

    const inner = [...ancestors, object];
    if (Array.isArray(object)) {
      return object.map((item, index) => {
        const result = visit(item, [...path, String(index)], inner);
        return result === undefined ? null : result;
      });
    }
    if (object instanceof Set) {
      return visit([...object], path, ancestors);
    }

    let entries: Array<[string, unknown]>;
    if (object instanceof Map) {
      entries = [...object].map(([key, item]) => [String(key), item]);
    } else if (object instanceof Error) {
      entries = [
        ['name', object.name],
        ['message', object.message],
      ];
    } else if (
      !isPlainObject(object) &&
      typeof (object as { toJSON?: unknown }).toJSON === 'function'
    ) {
      return visit((object as { toJSON: () => unknown }).toJSON(), path, inner);
    } else {
      entries = Object.entries(object);
    }

    const out: Record<string, unknown> = {};
    for (const [key, item] of entries) {
      if (isSensitiveKey(key)) {
        out[key] = REDACTED;
        continue;
      }
      const result = visit(item, [...path, key], inner);
      if (result !== undefined) out[key] = result;
    }
    return out;
  };

  /** A JSON-safe copy of `value` with sensitive values removed. */
  const value = (input: unknown, path: string[] = []) => visit(input, path, []);

  /** A JSON-safe copy of an object, for `data` and log context; anything else becomes `null`. */
  const record = (input: unknown, path: string[] = []): Record<string, unknown> | null => {
    const result = value(input, path);
    return isPlainObject(result) ? result : null;
  };

  /**
   * A `SafeError` for anything a job threw. The stack is kept only when the job sets
   * `captureStack`, and is limited in length like the message.
   */
  const error = (thrown: unknown, captureStack = false): SafeErrorValue => {
    const isError =
      thrown instanceof Error ||
      (typeof thrown === 'object' && thrown !== null && 'message' in thrown);
    const source = isError
      ? (thrown as { name?: unknown; message?: unknown; stack?: unknown })
      : {};
    const text = (input: unknown, key: string, max: number, fallback: string) => {
      const cleaned = value(typeof input === 'string' ? input : fallback, ['error', key]);
      return truncate(typeof cleaned === 'string' ? cleaned : String(cleaned), max);
    };
    let fallbackMessage = '';
    if (!isError) {
      const shown = value(thrown);
      fallbackMessage =
        typeof shown === 'string' ? shown : (JSON.stringify(shown) ?? String(thrown));
    }
    const safe: SafeErrorValue = {
      name: text(source.name, 'name', MAX_ERROR_NAME, isError ? 'Error' : 'NonError'),
      message: text(source.message, 'message', MAX_ERROR_MESSAGE, fallbackMessage),
    };
    if (captureStack && typeof source.stack === 'string') {
      safe.stack = text(source.stack, 'stack', MAX_STACK, '');
    }
    return safe;
  };

  return { value, record, error, isSensitiveKey };
};

export type Sanitizer = ReturnType<typeof createSanitizer>;

/**
 * Applies `maxDataBytes` to a sanitized `data` object. A larger value is replaced by a marker
 * under the reserved `_jobRuns` key, so the run still records that the job produced data.
 */
export const limitData = (
  data: Record<string, unknown> | null,
  maxBytes: number
): Record<string, unknown> | null => {
  if (data === null) return null;
  const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8');
  if (bytes <= maxBytes) return data;
  return { _jobRuns: { dataTooLarge: { bytes, maxBytes } } };
};

/**
 * Adds `_jobRuns.droppedLogLines` to a run's `data` when log lines weren't stored (spec §8 item 6),
 * next to any other `_jobRuns` marker. Unchanged when nothing was dropped.
 */
export const withDroppedLogLines = (
  data: Record<string, unknown> | null,
  droppedLogLines: number
): Record<string, unknown> | null => {
  if (droppedLogLines <= 0) return data;
  const markers = data?._jobRuns;
  return {
    ...data,
    _jobRuns: {
      ...(typeof markers === 'object' && markers !== null && !Array.isArray(markers)
        ? markers
        : {}),
      droppedLogLines,
    },
  };
};
