import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from './errors';
import { createMutex } from './mutex';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createMutex', () => {
  it('runs tasks one at a time in call order', async () => {
    const mutex = createMutex();
    const events: string[] = [];
    const task = (name: string, ms: number) => async () => {
      events.push(`start ${name}`);
      await delay(ms);
      events.push(`end ${name}`);
      return name;
    };

    const results = await Promise.all([mutex.run(task('a', 20)), mutex.run(task('b', 1))]);

    expect(results).toEqual(['a', 'b']);
    expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('keeps going after a failed task', async () => {
    const mutex = createMutex();
    await expect(mutex.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(mutex.run(async () => 'next')).resolves.toBe('next');
  });
});

describe('isUniqueViolation', () => {
  it('recognizes PostgreSQL, MySQL and SQLite unique errors', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ code: 'ER_DUP_ENTRY' })).toBe(true);
    expect(isUniqueViolation({ code: 'SQLITE_CONSTRAINT_UNIQUE' })).toBe(true);
    expect(
      isUniqueViolation(new Error('UNIQUE constraint failed: content_tree_folder_items.x'))
    ).toBe(true);
    expect(isUniqueViolation({ cause: { code: '23505' } })).toBe(true);
  });

  it('does not treat other errors as conflicts', () => {
    expect(isUniqueViolation(new Error('connection refused'))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});
