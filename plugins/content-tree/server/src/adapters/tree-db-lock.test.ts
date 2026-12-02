import { describe, expect, it, vi } from 'vitest';
import { lockTree, TREE_LOCK_KEY } from './tree-db-lock';

/** A knex-like transaction that records each locking select and answers with `rows` in turn. */
const fakeTrx = (...answers: unknown[][]) => {
  const calls: Array<{ table: string; column: string; where: unknown }> = [];
  const trx = (table: string) => ({
    select: (column: string) => ({
      where: (where: Record<string, unknown>) => ({
        forUpdate: async () => {
          calls.push({ table, column, where });
          return answers.shift() ?? [];
        },
      }),
    }),
  });
  return { trx, calls };
};

const strapiFor = (client: string, tableName = 'strapi_core_store_settings') =>
  ({
    db: { dialect: { client }, metadata: { get: () => ({ tableName }) } },
  }) as any;

describe('lockTree', () => {
  it('locks the plugin settings row with SELECT … FOR UPDATE on PostgreSQL', async () => {
    const { trx, calls } = fakeTrx([{ id: 7 }]);
    const seed = vi.fn();
    await lockTree(strapiFor('postgres'), trx, seed);
    expect(calls).toEqual([
      { table: 'strapi_core_store_settings', column: 'id', where: { key: TREE_LOCK_KEY } },
    ]);
    expect(TREE_LOCK_KEY).toBe('plugin_content-tree_settings');
    expect(seed).not.toHaveBeenCalled();
  });

  it('uses the core store table name from the database metadata (MySQL too)', async () => {
    const { trx, calls } = fakeTrx([{ id: 1 }]);
    await lockTree(strapiFor('mysql', 'custom_core_store'), trx, vi.fn());
    expect(calls[0].table).toBe('custom_core_store');
  });

  it('writes the settings row and locks again when it is missing', async () => {
    const { trx, calls } = fakeTrx([], [{ id: 9 }]);
    const seed = vi.fn(async () => undefined);
    await lockTree(strapiFor('postgres'), trx, seed);
    expect(seed).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(2);
  });

  it('fails rather than run unprotected when the row still cannot be locked', async () => {
    const { trx } = fakeTrx([], []);
    await expect(lockTree(strapiFor('postgres'), trx, async () => undefined)).rejects.toThrow(
      'could not be created'
    );
  });

  it.each(['sqlite', 'better-sqlite3'])('takes no lock on %s', async (client) => {
    const { trx, calls } = fakeTrx();
    await lockTree(strapiFor(client), trx, vi.fn());
    expect(calls).toHaveLength(0);
  });
});
