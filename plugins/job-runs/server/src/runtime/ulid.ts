import { randomBytes } from 'node:crypto';

/**
 * ULIDs for run IDs (spec §3.3): 26 Crockford base32 characters, a 48-bit millisecond timestamp
 * then 80 random bits. Our own code on `node:crypto`, so no runtime dependency (ADR-0008).
 *
 * **Monotonic:** IDs made in the same millisecond, or after the clock moves back, reuse the last
 * timestamp and add one to the random part, so IDs from one process always sort in the order they
 * were made.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_CHARS = 10;
const RANDOM_CHARS = 16;
const MAX_TIME = 2 ** 48 - 1;

export const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export const isUlid = (value: unknown): value is string =>
  typeof value === 'string' && ULID_PATTERN.test(value);

const encodeTime = (time: number) => {
  let out = '';
  let rest = time;
  for (let i = 0; i < TIME_CHARS; i += 1) {
    out = ALPHABET[rest % 32] + out;
    rest = Math.floor(rest / 32);
  }
  return out;
};

/** Each random byte keeps 5 bits; 256 is a multiple of 32, so every digit is equally likely. */
const randomDigits = (bytes: (size: number) => Uint8Array) =>
  Array.from(bytes(RANDOM_CHARS), (byte) => byte & 31);

/** Adds one to the random part; returns false when it was already the largest value. */
const increment = (digits: number[]) => {
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    if (digits[i] < 31) {
      digits[i] += 1;
      return true;
    }
    digits[i] = 0;
  }
  return false;
};

export const createUlidGenerator = (
  now: () => number = Date.now,
  bytes: (size: number) => Uint8Array = randomBytes
) => {
  let lastTime = -1;
  let digits: number[] = [];

  return (): string => {
    let time = now();
    if (!Number.isInteger(time) || time < 0 || time > MAX_TIME) {
      throw new Error('job-runs: the clock is outside the range a ULID can hold');
    }
    if (time > lastTime) {
      digits = randomDigits(bytes);
    } else {
      time = lastTime;
      // 2^80 IDs in one millisecond is out of reach; if it ever happens, move to the next one.
      if (!increment(digits)) {
        time += 1;
        digits = randomDigits(bytes);
      }
    }
    lastTime = time;
    return encodeTime(time) + digits.map((d) => ALPHABET[d]).join('');
  };
};

/** The timestamp a ULID holds, in milliseconds since the epoch. */
export const ulidTime = (id: string) =>
  [...id.slice(0, TIME_CHARS)].reduce((acc, char) => acc * 32 + ALPHABET.indexOf(char), 0);
