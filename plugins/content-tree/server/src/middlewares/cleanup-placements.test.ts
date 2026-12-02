import { describe, expect, it, vi } from 'vitest';
import { FOLDER_UID } from '../constants';
import { createPlacementCleanup } from './cleanup-placements';

const setup = (remainingRows: number) => {
  const removeForEntry = vi.fn(async () => 1);
  const count = vi.fn(async () => remainingRows);
  const warn = vi.fn();
  const strapi = {
    db: { query: () => ({ count }) },
    plugin: () => ({ service: () => ({ removeForEntry }) }),
    log: { warn },
  } as any;
  return { middleware: createPlacementCleanup(strapi), removeForEntry, count, warn };
};

const next = vi.fn(async () => 'result');

describe('placement cleanup middleware', () => {
  it('removes the placement when the last row of the document is deleted', async () => {
    const { middleware, removeForEntry, count } = setup(0);
    const result = await middleware(
      { action: 'delete', uid: 'api::page.page', params: { documentId: 'd1' } },
      next
    );
    expect(result).toBe('result');
    expect(count).toHaveBeenCalled();
    expect(removeForEntry).toHaveBeenCalledWith({
      contentType: 'api::page.page',
      documentId: 'd1',
    });
  });

  it('keeps the placement when only one locale was deleted', async () => {
    const { middleware, removeForEntry } = setup(1);
    await middleware(
      { action: 'delete', uid: 'api::page.page', params: { documentId: 'd1', locale: 'fr' } },
      next
    );
    expect(removeForEntry).not.toHaveBeenCalled();
  });

  it('ignores other actions and the plugin own content types', async () => {
    const { middleware, removeForEntry, count } = setup(0);
    await middleware(
      { action: 'unpublish', uid: 'api::page.page', params: { documentId: 'd1' } },
      next
    );
    await middleware({ action: 'delete', uid: FOLDER_UID, params: { documentId: 'd1' } }, next);
    expect(count).not.toHaveBeenCalled();
    expect(removeForEntry).not.toHaveBeenCalled();
  });

  it('logs instead of failing the delete when cleanup throws', async () => {
    const { middleware, removeForEntry, warn } = setup(0);
    removeForEntry.mockRejectedValueOnce(new Error('db down'));
    await expect(
      middleware({ action: 'delete', uid: 'api::page.page', params: { documentId: 'd1' } }, next)
    ).resolves.toBe('result');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
  });
});
