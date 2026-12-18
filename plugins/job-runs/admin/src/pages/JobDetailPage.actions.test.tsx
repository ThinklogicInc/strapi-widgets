/** @vitest-environment jsdom */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { instance, job, run } from '../testing/fixtures';
import { renderPage } from '../testing/render';
import {
  notifications,
  requests,
  setAnswers,
  setPermissions,
  setResponses,
} from '../testing/strapi-admin';
import { setVisibility } from '../testing/visibility';
import { JobDetailPage } from './JobDetailPage';

const JOB = '/job-runs/jobs/nightly-report';
const RUNS = `${JOB}/runs?limit=20`;
const TRIGGER = `POST ${JOB}/trigger`;
const nightly = job('nightly-report', { schedule: '0 0 2 * * *' });
const manualOnly = job('nightly-report'); // no schedule: polls all the same (UI-022)

const answers = (runs = [run({ runId: 'R1' })], definition = nightly) => ({
  [JOB]: { body: { data: { ...definition, instance } } },
  [RUNS]: { body: { data: runs, meta: { nextCursor: null } } },
});

const show = async () => {
  renderPage(<JobDetailPage />, { path: '/jobs/nightly-report', route: 'jobs/:name' });
  await screen.findByRole('heading', { level: 1 });
  await act(async () => {});
};

const count = (path: string) => requests.filter((request) => request === path).length;
const tick = (ms = 5_000) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  setResponses({});
  setPermissions({ canTrigger: true });
  setVisibility('visible');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('"Run now" on job detail (UI-021, UI-050)', () => {
  it('is hidden without the trigger permission, in the header and the empty state', async () => {
    setPermissions({});
    setResponses(answers([]));
    await show();
    expect(screen.getByText(/No runs yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
  });

  it('is offered in the "No runs yet" state too', async () => {
    setResponses(answers([]));
    await show();
    expect(screen.getAllByRole('button', { name: 'Run now' })).toHaveLength(2);
  });

  it('starts a run, says so with a link to it, and shows the newest runs at once', async () => {
    setResponses({ ...answers(), [TRIGGER]: { body: { data: { runId: 'R9' } } } });
    await show();
    expect(count(RUNS)).toBe(1);
    await userEvent.click(screen.getByRole('button', { name: 'Run now' }));
    await act(async () => {});
    expect(count(TRIGGER)).toBe(1);
    expect(notifications).toEqual([
      {
        type: 'success',
        message: 'Run started.',
        link: { url: '/plugins/job-runs/runs/R9', label: 'Open the run' },
      },
    ]);
    expect(count(RUNS)).toBe(2);
  });

  it('sends one request however fast it is clicked', async () => {
    setResponses({ ...answers(), [TRIGGER]: { body: { data: { runId: 'R9' } } } });
    await show();
    const button = screen.getByRole('button', { name: 'Run now' });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => {});
    expect(count(TRIGGER)).toBe(1);
  });

  it.each([
    [
      409,
      { reason: 'running', runId: 'R5' },
      'warning',
      'nightly-report is already running on this instance.',
      '/plugins/job-runs/runs/R5',
    ],
    [409, { reason: 'locked' }, 'warning', 'nightly-report is running on another instance', null],
    [409, { reason: 'lock-capacity' }, 'warning', 'Too many singleton jobs', null],
    [503, { reason: 'lock-failed' }, 'danger', "its lock couldn't be taken", null],
    [503, { reason: 'shutting-down' }, 'warning', 'this instance is shutting down', null],
    [503, undefined, 'danger', "The run store isn't answering", null],
    [404, undefined, 'danger', "There's no job named nightly-report", null],
    [403, undefined, 'danger', "You don't have permission to start runs.", null],
    [500, undefined, 'danger', "nightly-report couldn't be started.", null],
  ])('on %i %j, warns with its own message', async (status, details, type, text, link) => {
    setResponses({
      ...answers(),
      [TRIGGER]: { status, body: details ? { error: { status, details } } : undefined },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Run now' }));
    await act(async () => {});
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.type).toBe(type);
    expect(notifications[0]?.message).toContain(text);
    expect(notifications[0]?.link?.url ?? null).toBe(link);
    expect(count(RUNS)).toBe(1); // nothing was recorded, so nothing else changes
  });
});

describe('auto-refresh on job detail (UI-022)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  it('reloads the runs every 5 s, for a job without a schedule too, and shows new runs', async () => {
    setResponses(answers([run({ runId: 'R1' })], manualOnly));
    await show();
    expect(count(RUNS)).toBe(1);
    setAnswers({
      [RUNS]: {
        body: {
          data: [run({ runId: 'R2', status: 'running', durationMs: null }), run({ runId: 'R1' })],
          meta: { nextCursor: null },
        },
      },
    });
    await tick();
    expect(count(RUNS)).toBe(2);
    expect(screen.getAllByText('Running').length).toBeGreaterThan(0);
    await tick();
    expect(count(RUNS)).toBe(3);
  });

  it('keeps the table while refreshing, and after a refresh fails', async () => {
    setResponses(answers([run({ runId: 'R1', summary: 'first run' })]));
    await show();
    setAnswers({ [RUNS]: { status: 503 } });
    await tick();
    expect(count(RUNS)).toBe(2);
    expect(screen.getByText('first run')).toBeTruthy();
    expect(screen.queryByText(/isn't answering/)).toBeNull();
  });

  it('pauses while the page is hidden, and refreshes at once when it is visible again', async () => {
    setResponses(answers());
    await show();
    act(() => setVisibility('hidden'));
    await tick(20_000);
    expect(count(RUNS)).toBe(1);
    act(() => setVisibility('visible'));
    await act(async () => {});
    expect(count(RUNS)).toBe(2);
    await tick();
    expect(count(RUNS)).toBe(3);
  });

  it("doesn't refresh an older page, so paging back isn't disturbed", async () => {
    const older = `${JOB}/runs?cursor=c1&limit=20`;
    setResponses({
      ...answers(),
      [RUNS]: { body: { data: [run({ runId: 'R2' })], meta: { nextCursor: 'c1' } } },
      [older]: { body: { data: [run({ runId: 'R1' })], meta: { nextCursor: null } } },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(count(older)).toBe(1));
    await tick(15_000);
    expect(count(older)).toBe(1);
    expect(count(RUNS)).toBe(1);
  });

  it('stops when the page is left', async () => {
    setResponses(answers());
    const { unmount } = renderPage(<JobDetailPage />, {
      path: '/jobs/nightly-report',
      route: 'jobs/:name',
    });
    await screen.findByRole('heading', { level: 1 });
    await act(async () => {});
    unmount();
    await tick(15_000);
    expect(count(RUNS)).toBe(1);
  });
});
