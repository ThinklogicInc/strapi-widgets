import { describe, expect, it } from 'vitest';
import { runTreeChange } from './tree-change';

/**
 * A Strapi whose transaction and locking select record the order of events. On PostgreSQL the
 * lock must be the first statement of the transaction, before any check or write.
 */
const recordingStrapi = (events: string[]) =>
  ({
    db: {
      dialect: { client: 'postgres' },
      metadata: { get: () => ({ tableName: 'strapi_core_store_settings' }) },
      transaction: async (fn: (params: { trx: unknown }) => Promise<unknown>) => {
        events.push('begin');
        const trx = () => ({
          select: () => ({
            where: () => ({
              forUpdate: async () => {
                events.push('lock');
                return [{ id: 1 }];
              },
            }),
          }),
        });
        try {
          const result = await fn({ trx });
          events.push('commit');
          return result;
        } catch (error) {
          events.push('rollback');
          throw error;
        }
      },
    },
    plugin: () => ({ service: () => ({ seedFromConfig: async () => undefined }) }),
  }) as any;

describe('runTreeChange', () => {
  it('takes the database lock first, then runs the work, inside one transaction', async () => {
    const events: string[] = [];
    const result = await runTreeChange(recordingStrapi(events), async () => {
      events.push('work');
      return 42;
    });
    expect(result).toBe(42);
    expect(events).toEqual(['begin', 'lock', 'work', 'commit']);
  });

  it('rolls back and rethrows when the work fails, and later changes still run', async () => {
    const events: string[] = [];
    const strapi = recordingStrapi(events);
    const boom = new Error('depth');
    await expect(
      runTreeChange(strapi, async () => {
        throw boom;
      })
    ).rejects.toBe(boom);
    await runTreeChange(strapi, async () => events.push('next'));
    expect(events).toEqual(['begin', 'lock', 'rollback', 'begin', 'lock', 'next', 'commit']);
  });

  it('runs changes from one process one at a time, in call order', async () => {
    const events: string[] = [];
    const strapi = recordingStrapi(events);
    const slow = runTreeChange(strapi, async () => {
      events.push('slow start');
      await new Promise((resolve) => setTimeout(resolve, 20));
      events.push('slow end');
    });
    const fast = runTreeChange(strapi, async () => events.push('fast'));
    await Promise.all([slow, fast]);
    expect(events.indexOf('fast')).toBeGreaterThan(events.indexOf('slow end'));
  });
});
