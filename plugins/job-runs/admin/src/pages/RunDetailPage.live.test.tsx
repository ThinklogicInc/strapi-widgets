/** @vitest-environment jsdom */
import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { instance, line, runDetail } from '../testing/fixtures';
import { renderPage } from '../testing/render';
import { requests, setAnswers, setResponses } from '../testing/strapi-admin';
import { setVisibility } from '../testing/visibility';
import { RunDetailPage } from './RunDetailPage';

const ID = '01M8SBSSTWZQHXETP3K69TX7GH';
const RUN = `/job-runs/runs/${ID}`;
const LOGS = `${RUN}/logs?limit=100`;
const SETTINGS = '/job-runs/settings';

const running = runDetail({ status: 'running', finishedAt: null, durationMs: null, logCount: 2 });
const logs = (seqs: number[], nextCursor: string | null = null) => ({
  body: { data: seqs.map((seq) => line(seq)), meta: { nextCursor } },
});

const show = async () => {
  renderPage(<RunDetailPage />, { path: `/runs/${ID}`, route: 'runs/:runId' });
  await screen.findByRole('heading', { level: 1 });
  await act(async () => {});
};
const count = (path: string) => requests.filter((request) => request === path).length;
const tick = (ms = 5_000) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The page's own live region (the Design System renders other `status` regions). */
const announcer = () =>
  screen
    .getAllByRole('status')
    .find((el) => el.getAttribute('aria-live') === 'polite' && el.tagName === 'SPAN');
const shownLines = () => screen.queryAllByText(/^line \d+$/).map((cell) => cell.textContent);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  setVisibility('visible');
  setResponses({
    [RUN]: { body: { data: running } },
    [LOGS]: logs([1, 2]),
    [SETTINGS]: { body: { data: { instance } } },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('auto-refresh on run detail (UI-036)', () => {
  it('says it is updating, and appends new log lines without repeating any', async () => {
    await show();
    expect(screen.getByText('Updating every 5 s')).toBeTruthy();
    expect(shownLines()).toEqual(['line 1', 'line 2']);
    setAnswers({ [LOGS]: logs([1, 2, 3]) });
    await tick();
    expect(count(RUN)).toBe(2);
    expect(count(LOGS)).toBe(2);
    expect(shownLines()).toEqual(['line 1', 'line 2', 'line 3']);
  });

  it('follows onto the next page when the last one fills up', async () => {
    setAnswers({ [LOGS]: logs([1, 2], 'c2'), [`${RUN}/logs?cursor=c2&limit=100`]: logs([3]) });
    await show();
    await tick();
    expect(count(`${RUN}/logs?cursor=c2&limit=100`)).toBe(1);
    expect(shownLines()).toEqual(['line 1', 'line 2', 'line 3']);
  });

  it('stops when the run finishes: one last log refresh, and "Run finished" said once', async () => {
    await show();
    expect(announcer()?.textContent).toBe('');
    setAnswers({
      [RUN]: { body: { data: { ...running, status: 'succeeded', durationMs: 900 } } },
      [LOGS]: logs([1, 2, 3]),
    });
    await tick();
    await act(async () => {});
    expect(screen.queryByText('Updating every 5 s')).toBeNull();
    expect(announcer()?.textContent).toBe('Run finished');
    expect(shownLines()).toEqual(['line 1', 'line 2', 'line 3']);
    const [runs, lines] = [count(RUN), count(LOGS)];
    await tick(20_000);
    expect([count(RUN), count(LOGS)]).toEqual([runs, lines]);
  });

  it("doesn't refresh a run that has already finished, or announce it", async () => {
    setAnswers({ [RUN]: { body: { data: runDetail() } } });
    await show();
    expect(screen.queryByText('Updating every 5 s')).toBeNull();
    await tick(20_000);
    expect(count(RUN)).toBe(1);
    expect(announcer()?.textContent).toBe('');
  });

  it("doesn't refresh an abandoned run: it's still running in the store, but nothing updates it", async () => {
    setAnswers({ [RUN]: { body: { data: { ...running, abandoned: true } } } });
    await show();
    expect(screen.getByText('Abandoned')).toBeTruthy();
    expect(screen.queryByText('Updating every 5 s')).toBeNull();
    await tick(20_000);
    expect([count(RUN), count(LOGS)]).toEqual([1, 1]);
    expect(announcer()?.textContent).toBe('');
  });

  it('stops when the run becomes abandoned, without saying it finished', async () => {
    await show();
    setAnswers({ [RUN]: { body: { data: { ...running, abandoned: true } } } });
    await tick();
    await act(async () => {});
    expect(screen.getByText('Abandoned')).toBeTruthy();
    expect(screen.queryByText('Updating every 5 s')).toBeNull();
    expect(announcer()?.textContent).toBe('');
    const runs = count(RUN);
    await tick(20_000);
    expect(count(RUN)).toBe(runs);
  });

  it("keeps refreshing a run that didn't stop after its timeout: it may still finish", async () => {
    setAnswers({
      [RUN]: {
        body: {
          data: { ...running, overdueAfterTimeout: true, timedOutAt: '2026-11-30T10:00:05.000Z' },
        },
      },
    });
    await show();
    expect(screen.getByText('Updating every 5 s')).toBeTruthy();
    await tick();
    expect(count(RUN)).toBe(2);
  });

  it('pauses while the page is hidden', async () => {
    await show();
    act(() => setVisibility('hidden'));
    await tick(20_000);
    expect(count(RUN)).toBe(1);
    act(() => setVisibility('visible'));
    await act(async () => {});
    expect(count(RUN)).toBe(2);
  });
});
