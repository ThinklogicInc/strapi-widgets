import { describe, expect, it } from 'vitest';

import en from './translations/en.json';

describe('admin translations', () => {
  it('names the plugin "Job Runs" (UI-001)', () => {
    expect(en['plugin.name']).toBe('Job Runs');
  });

  it('has every key the wording table names, and no placeholder page any more (UI-003 replaced)', () => {
    for (const key of [
      'jobs.title',
      'status.failed',
      'banner.cronOff',
      'badge.timeoutOverdue',
      'empty.jobs',
    ]) {
      expect(en).toHaveProperty([key]);
    }
    expect(en).not.toHaveProperty(['home.title']);
  });
});

describe('translation keys used in the admin code', () => {
  it('are all in en.json (static keys passed to t() or getTranslation())', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? entry.name === 'testing'
            ? []
            : files(join(dir, entry.name))
          : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
            ? [join(dir, entry.name)]
            : []
      );
    const missing: string[] = [];
    for (const file of files(__dirname)) {
      for (const [, key] of readFileSync(file, 'utf8').matchAll(
        /\b(?:t|getTranslation)\(\s*'([^']+)'/g
      )) {
        if (!(key in en)) missing.push(`${key} (${file.slice(__dirname.length + 1)})`);
      }
    }
    expect(missing).toEqual([]);
  });
});
