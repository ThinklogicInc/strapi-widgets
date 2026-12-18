import type { Core } from '@strapi/strapi';
import { describe, expect, it, vi } from 'vitest';

import { RunNotStartedError } from '../runtime/errors';
import createActions from './actions';

const setup = (start: (...args: unknown[]) => Promise<unknown>) => {
  const services: Record<string, unknown> = {
    runner: { start: vi.fn(start) },
    registry: { get: (name: string) => (name === 'known-job' ? { name } : undefined) },
  };
  const strapi = {
    log: { info: vi.fn(), warn: vi.fn() },
    plugin: () => ({ service: (n: string) => services[n] }),
  } as unknown as Core.Strapi;
  const ctx = {
    params: { name: 'known-job' },
    query: {},
    state: { user: { id: 7 } },
    status: 200,
    body: undefined as unknown,
    badRequest: vi.fn(),
    notFound: vi.fn(),
  };
  return {
    actions: createActions({ strapi }),
    ctx,
    runner: services.runner as { start: ReturnType<typeof vi.fn> },
  };
};

describe('admin API actions (spec §11)', () => {
  it('starts a manual run for the signed-in admin and answers 202 with its ID', async () => {
    const { actions, ctx, runner } = setup(async () => ({
      ran: true,
      runId: 'R1',
      done: Promise.resolve(),
    }));
    await actions.trigger(ctx as never);
    expect(runner.start).toHaveBeenCalledWith('known-job', { trigger: 'manual', triggeredBy: 7 });
    expect(ctx.status).toBe(202);
    expect(ctx.body).toEqual({ data: { runId: 'R1' } });
  });

  it.each([
    [
      { ran: false, reason: 'running', runId: 'R0' },
      { reason: 'running', runId: 'R0' },
    ],
    [{ ran: false, reason: 'locked' }, { reason: 'locked' }],
    [{ ran: false, reason: 'lock-capacity' }, { reason: 'lock-capacity' }],
  ])('answers 409 with the reason for %j', async (result, details) => {
    const { actions, ctx } = setup(async () => result);
    await actions.trigger(ctx as never);
    expect(ctx.status).toBe(409);
    expect(ctx.body).toMatchObject({ error: { status: 409, name: 'ConflictError', details } });
  });

  it.each(['lock-failed', 'shutting-down'] as const)('answers 503 for %s', async (reason) => {
    const { actions, ctx } = setup(async () => {
      throw new RunNotStartedError('internal detail', reason);
    });
    await actions.trigger(ctx as never);
    expect(ctx.status).toBe(503);
    expect(ctx.body).toMatchObject({ error: { status: 503, details: { reason } } });
    expect(JSON.stringify(ctx.body)).not.toContain('internal detail');
  });

  it('answers 404 for a job that isn’t registered, without starting anything', async () => {
    const { actions, ctx, runner } = setup(async () => ({ ran: true, runId: 'R1' }));
    ctx.params.name = 'other-job';
    await actions.trigger(ctx as never);
    expect(ctx.notFound).toHaveBeenCalled();
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('runs maintenance as job-runs:maintenance', async () => {
    const { actions, ctx, runner } = setup(async () => ({ ran: true, runId: 'M1' }));
    await actions.maintenance(ctx as never);
    expect(runner.start).toHaveBeenCalledWith('job-runs:maintenance', {
      trigger: 'manual',
      triggeredBy: 7,
    });
    expect(ctx.status).toBe(202);
  });
});
