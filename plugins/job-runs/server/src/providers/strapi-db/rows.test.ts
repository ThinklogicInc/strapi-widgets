import { describe, expect, it } from 'vitest';

import { decodeCursor, encodeCursor, isLogCursor, isRunCursor, toDate, toJson } from './rows';

describe('strapi-db row helpers', () => {
  it('round-trips cursors and rejects tampered ones', () => {
    const cursor = encodeCursor({ t: 1700000000000, id: '01ABC' });
    expect(decodeCursor(cursor, isRunCursor)).toEqual({ t: 1700000000000, id: '01ABC' });
    expect(decodeCursor(undefined, isRunCursor)).toBeNull();
    for (const bad of [
      'not-base64-json',
      encodeCursor({ t: 'yesterday', id: '01ABC' }),
      encodeCursor({ t: 1, id: { $gt: '' } }),
      encodeCursor({ seq: 1.5 }),
    ]) {
      expect(() => decodeCursor(bad, isRunCursor)).toThrow('invalid page cursor');
      expect(() => decodeCursor(bad, isLogCursor)).toThrow('invalid page cursor');
    }
  });

  it('reads dates and JSON in the forms drivers return', () => {
    expect(toDate('2026-01-02T03:04:05.006Z')?.toISOString()).toBe('2026-01-02T03:04:05.006Z');
    expect(toDate(1767323045006)?.getTime()).toBe(1767323045006);
    expect(toDate(null)).toBeNull();
    expect(toDate('nonsense')).toBeNull();
    expect(toJson('{"a":1}')).toEqual({ a: 1 });
    expect(toJson({ a: 1 })).toEqual({ a: 1 });
    expect(toJson(null)).toBeNull();
  });
});
