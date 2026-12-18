import { describe, expect, it } from 'vitest';

import { createUlidGenerator, isUlid, ULID_PATTERN, ulidTime } from './ulid';

const fixedBytes = (value: number) => (size: number) => new Uint8Array(size).fill(value);

describe('ULID generator (spec §3.3)', () => {
  it('makes 26-character Crockford base32 IDs that hold the time', () => {
    const now = Date.UTC(2026, 10, 25, 12, 0, 0, 123);
    const id = createUlidGenerator(() => now)();
    expect(id).toMatch(ULID_PATTERN);
    expect(isUlid(id)).toBe(true);
    expect(ulidTime(id)).toBe(now);
  });

  it('encodes known values exactly', () => {
    expect(createUlidGenerator(() => 0, fixedBytes(0))()).toBe('0'.repeat(26));
    // 31 per digit is Z; the largest time (2^48 - 1) is 7ZZZZZZZZZ.
    expect(createUlidGenerator(() => 2 ** 48 - 1, fixedBytes(31))()).toBe(`7${'Z'.repeat(25)}`);
  });

  it('uses random bits: two generators in the same millisecond differ', () => {
    const a = createUlidGenerator(() => 1000)();
    const b = createUlidGenerator(() => 1000)();
    expect(a.slice(0, 10)).toBe(b.slice(0, 10));
    expect(a).not.toBe(b);
  });

  it('sorts in creation order within one millisecond', () => {
    const next = createUlidGenerator(() => 1000);
    const ids = Array.from({ length: 1000 }, next);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(1000);
  });

  it('sorts in creation order across milliseconds, even when the clock moves back', () => {
    const times = [5000, 5001, 4000, 4000, 5002];
    const next = createUlidGenerator(() => times.shift() as number);
    const ids = Array.from({ length: 5 }, next);
    expect([...ids].sort()).toEqual(ids);
    expect(ulidTime(ids[2])).toBe(5001);
  });

  it('moves to the next millisecond when the random part is exhausted', () => {
    const next = createUlidGenerator(() => 1000, fixedBytes(31));
    const first = next();
    const second = next();
    expect(ulidTime(second)).toBe(1001);
    expect(second > first).toBe(true);
  });

  it('refuses a clock outside the ULID range', () => {
    expect(() => createUlidGenerator(() => -1)()).toThrow('outside the range');
    expect(() => createUlidGenerator(() => 2 ** 48)()).toThrow('outside the range');
  });

  it('rejects strings that are not ULIDs', () => {
    expect(isUlid('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(true);
    expect(isUlid('01arz3ndektsv4rrffq69g5fav')).toBe(false); // the plugin always writes uppercase
    expect(isUlid('01ARZ3NDEKTSV4RRFFQ69G5FAI')).toBe(false); // I isn't in the alphabet
    expect(isUlid('81ARZ3NDEKTSV4RRFFQ69G5FAV')).toBe(false); // beyond 48 bits
    expect(isUlid(42)).toBe(false);
  });
});
