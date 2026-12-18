import { describe, expect, it } from 'vitest';

import { createSanitizer, limitData, REDACTED, withDroppedLogLines } from './sanitize';

describe('sensitive-value removal (spec §13 A09)', () => {
  const clean = createSanitizer();

  it('removes built-in keys at any depth, including inside arrays', () => {
    expect(
      clean.value({
        user: 'ana',
        password: 'p',
        nested: { deeper: { secret: 's', keep: 1 } },
        list: [{ token: 't', id: 1 }, [{ cookie: 'c' }]],
      })
    ).toEqual({
      user: 'ana',
      password: REDACTED,
      nested: { deeper: { secret: REDACTED, keep: 1 } },
      list: [{ token: REDACTED, id: 1 }, [{ cookie: REDACTED }]],
    });
  });

  it('matches keys ignoring case, and by containment', () => {
    const result = clean.value({
      PASSWORD: 1,
      Authorization: 2,
      accessToken: 3,
      clientSecret: 4,
      'X-Api-Key': 5,
      API_KEY: 6,
      apiKey: 7,
      db_password_hash: 8,
      tokenCount: 9, // a harmless key removed too: the safe side
      name: 'kept',
    });
    expect(result).toEqual({
      PASSWORD: REDACTED,
      Authorization: REDACTED,
      accessToken: REDACTED,
      clientSecret: REDACTED,
      'X-Api-Key': REDACTED,
      API_KEY: REDACTED,
      apiKey: REDACTED,
      db_password_hash: REDACTED,
      tokenCount: REDACTED,
      name: 'kept',
    });
  });

  it('removes a whole object or array under a sensitive key', () => {
    expect(clean.value({ secrets: { a: 1 }, tokens: ['x'] })).toEqual({
      secrets: REDACTED,
      tokens: REDACTED,
    });
  });

  it('adds the host redactKeys, matched the same way', () => {
    const custom = createSanitizer({ redactKeys: ['IBAN', 'social-security'] });
    expect(custom.value({ ibanNumber: 'x', SOCIAL_SECURITY: 'y', other: 'z' })).toEqual({
      ibanNumber: REDACTED,
      SOCIAL_SECURITY: REDACTED,
      other: 'z',
    });
  });

  it('passes every remaining leaf and its path to the host redact function', () => {
    const seen: string[] = [];
    const custom = createSanitizer({
      redact: (value, path) => {
        seen.push(path.join('.'));
        return typeof value === 'string' ? value.replace(/\d{16}/g, '****') : value;
      },
    });
    expect(custom.value({ card: '4111111111111111', n: 1, list: ['a'], password: 'p' })).toEqual({
      card: '****',
      n: 1,
      list: ['a'],
      password: REDACTED,
    });
    expect(seen).toEqual(['card', 'n', 'list.0']);
  });

  it('removes a leaf when the host redact function throws', () => {
    const custom = createSanitizer({
      redact: () => {
        throw new Error('bug in host code');
      },
    });
    expect(custom.value({ a: 'visible?' })).toEqual({ a: REDACTED });
  });

  it('returns plain JSON for awkward values', () => {
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    const shared = { x: 1 };
    let deep: Record<string, unknown> = {};
    const root = deep;
    for (let i = 0; i < 30; i += 1) {
      deep.next = {};
      deep = deep.next as Record<string, unknown>;
    }

    const result = clean.value({
      date: new Date('2026-11-25T00:00:00Z'),
      invalidDate: new Date('nope'),
      big: 10n,
      fn: () => 1,
      sym: Symbol('s'),
      undef: undefined,
      nan: Number.NaN,
      arr: [undefined, () => 1],
      buffer: Buffer.from('abc'),
      map: new Map([
        ['password', 'p'],
        ['k', 'v'],
      ]),
      set: new Set([1, 2]),
      error: new Error('boom'),
      circular,
      twice: [shared, shared],
      root,
    }) as Record<string, unknown>;

    expect(result).toMatchObject({
      date: '2026-11-25T00:00:00.000Z',
      invalidDate: null,
      big: '10',
      nan: null,
      arr: [null, null],
      buffer: '[binary, 3 bytes]',
      map: { password: REDACTED, k: 'v' },
      set: [1, 2],
      error: { name: 'Error', message: 'boom' },
      circular: { name: 'loop', self: '[Circular]' },
      twice: [{ x: 1 }, { x: 1 }],
    });
    expect(result).not.toHaveProperty('fn');
    expect(result).not.toHaveProperty('sym');
    expect(result).not.toHaveProperty('undef');
    expect(JSON.stringify(result)).toContain('[Too deep]');
  });

  it('record() keeps objects only', () => {
    expect(clean.record({ a: 1 })).toEqual({ a: 1 });
    expect(clean.record([1])).toBeNull();
    expect(clean.record('text')).toBeNull();
    expect(clean.record(null)).toBeNull();
  });
});

describe('safe errors', () => {
  const clean = createSanitizer({
    redact: (value) => (typeof value === 'string' ? value.replace('hunter2', '***') : value),
  });

  it('keeps name and message, and the stack only with captureStack', () => {
    class ImportError extends Error {
      name = 'ImportError';
    }
    const thrown = new ImportError('row 3 failed, password hunter2');
    expect(clean.error(thrown)).toEqual({
      name: 'ImportError',
      message: 'row 3 failed, password ***',
    });
    const withStack = clean.error(thrown, true);
    expect(withStack.stack).toContain('ImportError');
    expect(withStack.stack).not.toContain('hunter2');
  });

  it('describes values that are not errors', () => {
    expect(clean.error('plain text')).toEqual({ name: 'NonError', message: 'plain text' });
    expect(clean.error({ code: 1, token: 't' })).toEqual({
      name: 'NonError',
      message: `{"code":1,"token":"${REDACTED}"}`,
    });
    expect(clean.error(undefined)).toEqual({ name: 'NonError', message: 'undefined' });
    expect(clean.error({ message: 'error-like' })).toEqual({
      name: 'Error',
      message: 'error-like',
    });
  });

  it('limits the message length', () => {
    const { message } = clean.error(new Error('x'.repeat(10_000)));
    expect(message.length).toBe(2048);
    expect(message.endsWith('…')).toBe(true);
  });
});

describe('maxDataBytes', () => {
  it('keeps data within the limit and replaces larger data with a marker', () => {
    expect(limitData({ a: 'x' }, 1024)).toEqual({ a: 'x' });
    expect(limitData(null, 1024)).toBeNull();
    const big = { text: 'é'.repeat(600) }; // 1,200 bytes in UTF-8, 600 characters
    expect(limitData(big, 1024)).toEqual({
      _jobRuns: { dataTooLarge: { bytes: 1211, maxBytes: 1024 } },
    });
  });
});

describe('withDroppedLogLines (spec §8)', () => {
  it('adds the count next to other _jobRuns markers, and leaves data alone when none were dropped', () => {
    expect(withDroppedLogLines({ rows: 1 }, 0)).toEqual({ rows: 1 });
    expect(withDroppedLogLines(null, 0)).toBeNull();
    expect(withDroppedLogLines(null, 3)).toEqual({ _jobRuns: { droppedLogLines: 3 } });
    expect(
      withDroppedLogLines({ _jobRuns: { dataTooLarge: { bytes: 20_000, maxBytes: 16_384 } } }, 2)
    ).toEqual({
      _jobRuns: { dataTooLarge: { bytes: 20_000, maxBytes: 16_384 }, droppedLogLines: 2 },
    });
  });
});
