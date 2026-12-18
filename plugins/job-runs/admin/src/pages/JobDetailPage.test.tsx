/** @vitest-environment jsdom */
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { instance, job, run } from '../testing/fixtures';
import { renderPage } from '../testing/render';
import { requests, setResponses } from '../testing/strapi-admin';
import { JobDetailPage } from './JobDetailPage';

const JOB = '/job-runs/jobs/nightly-report';
const RUNS = `${JOB}/runs?limit=20`;
const nightly = job('nightly-report', {
  description: 'Builds the nightly sales report',
  schedule: '0 0 2 * * *',
  singleton: true,
  timeoutMs: 600_000,
  retention: { days: 30, maxRuns: 500 },
});

const show = async () => {
  renderPage(<JobDetailPage />, { path: '/jobs/nightly-report', route: 'jobs/:name' });
  await screen.findByRole('heading', { level: 1 });
  await act(async () => {});
};

beforeEach(() => setResponses({}));

describe('job detail page (UI-020, v0.4.1 wireframe)', () => {
  it('shows the job, its settings on one line, and its runs newest first', async () => {
    setResponses({
      [JOB]: { body: { data: { ...nightly, instance } } },
      [RUNS]: {
        body: {
          data: [
            run({
              runId: 'R2',
              trigger: 'manual',
              triggeredBy: 1,
              triggeredByName: 'Alex R.',
              summary: 'Report built: 1,284 orders',
              instance: 'reports-worker-eu-west-07.example.internal',
            }),
            run({
              runId: 'R1',
              status: 'failed',
              durationMs: 41_200,
              error: { name: 'LockLostError', message: 'lost' },
            }),
            run({
              runId: 'R0',
              status: 'running',
              durationMs: null,
              finishedAt: null,
              abandoned: true,
            }),
          ],
          meta: { nextCursor: null },
        },
      },
    });
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('nightly-report');
    expect(screen.getByText('Singleton')).toBeTruthy();
    expect(screen.getByText('Builds the nightly sales report')).toBeTruthy();
    expect(
      screen.getByText(
        'Schedule: Daily at 02:00 (0 0 2 * * *) · Timeout: 10m 00s · Overlap: skip · Keeps 30 days, 500 runs'
      )
    ).toBeTruthy();
    expect(requests).toEqual([JOB, RUNS]);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByRole('link', { name: '9 minutes ago' }).getAttribute('href')).toBe(
      '/runs/R2'
    );
    expect(first.getByText('Manual, by Alex R.')).toBeTruthy();
    expect(first.getByText('reports-worker-eu-west-…')).toBeTruthy();
    expect(first.getByText('Report built: 1,284 orders')).toBeTruthy();
    const second = within(rows[1] as HTMLElement);
    expect(second.getByText('Failed')).toBeTruthy();
    expect(second.getByText('Lock lost')).toBeTruthy();
    expect(second.getByText('41.2 s')).toBeTruthy();
    const third = within(rows[2] as HTMLElement);
    expect(third.getByText('Abandoned')).toBeTruthy();
    expect(third.getByText(/^running for /)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Newer' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Older' }).hasAttribute('disabled')).toBe(true);
  });

  it('pages older and back newer with the store’s cursors', async () => {
    setResponses({
      [JOB]: { body: { data: { ...nightly, instance } } },
      [RUNS]: { body: { data: [run({ runId: 'A' })], meta: { nextCursor: 'c1' } } },
      [`${JOB}/runs?cursor=c1&limit=20`]: {
        body: { data: [run({ runId: 'B', summary: 'page two' })], meta: { nextCursor: null } },
      },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(await screen.findByText('page two')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Older' }).hasAttribute('disabled')).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Newer' }));
    await act(async () => {});
    expect(screen.queryByText('page two')).toBeNull();
    expect(requests.at(-1)).toBe(RUNS);
  });

  it('keeps the current rows while the next page or filter loads, with a small loader (F-020-2)', async () => {
    let releasePage = () => {};
    let releaseFilter = () => {};
    setResponses({
      [JOB]: { body: { data: { ...nightly, instance } } },
      [RUNS]: {
        body: { data: [run({ runId: 'A', summary: 'page one' })], meta: { nextCursor: 'c1' } },
      },
      [`${JOB}/runs?cursor=c1&limit=20`]: {
        body: { data: [run({ runId: 'B', summary: 'page two' })], meta: { nextCursor: null } },
        until: new Promise<void>((resolve) => {
          releasePage = resolve;
        }),
      },
      [`${JOB}/runs?status=failed&cursor=c1&limit=20`]: {
        body: { data: [], meta: { nextCursor: null } },
      },
      [`${JOB}/runs?status=failed&limit=20`]: {
        body: { data: [], meta: { nextCursor: null } },
        until: new Promise<void>((resolve) => {
          releaseFilter = resolve;
        }),
      },
    });
    await show();
    expect(screen.queryByText('Loading…')).toBeNull();

    // Paging: page one stays, with no full-page loader, and "Older" waits for the answer.
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(screen.getByText('page one')).toBeTruthy();
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Older' }).hasAttribute('disabled')).toBe(true);
    await act(async () => releasePage());
    expect(await screen.findByText('page two')).toBeTruthy();
    expect(screen.queryByText('page one')).toBeNull();
    expect(screen.queryByText('Loading…')).toBeNull();

    // Filtering: page two stays until the filtered answer replaces it.
    await userEvent.click(screen.getByRole('combobox', { name: 'Status' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Failed' }));
    expect(screen.getByText('page two')).toBeTruthy();
    expect(screen.getByText('Loading…')).toBeTruthy();
    await act(async () => releaseFilter());
    expect(await screen.findByText('No failed runs.')).toBeTruthy();
    expect(screen.queryByText('page two')).toBeNull();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('replaces the kept rows with the error when the next page fails', async () => {
    setResponses({
      [JOB]: { body: { data: { ...nightly, instance } } },
      [RUNS]: {
        body: { data: [run({ runId: 'A', summary: 'page one' })], meta: { nextCursor: 'c1' } },
      },
      [`${JOB}/runs?cursor=c1&limit=20`]: { status: 503 },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(await screen.findByText(/isn't answering/)).toBeTruthy();
    expect(screen.queryByText('page one')).toBeNull();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('filters by status, resets paging, and offers to show all when nothing matches', async () => {
    setResponses({
      [JOB]: { body: { data: { ...nightly, instance } } },
      [RUNS]: { body: { data: [run()], meta: { nextCursor: null } } },
      [`${JOB}/runs?status=failed&limit=20`]: { body: { data: [], meta: { nextCursor: null } } },
    });
    await show();
    await userEvent.click(screen.getByRole('combobox', { name: 'Status' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Failed' }));
    expect(await screen.findByText('No failed runs.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show all statuses' }));
    expect(await screen.findByText('Succeeded')).toBeTruthy();
  });

  it('says when the job has no runs yet', async () => {
    setResponses({
      [JOB]: { body: { data: { ...job('quiet'), instance } } },
      [RUNS]: { body: { data: [], meta: { nextCursor: null } } },
    });
    await show();
    expect(screen.getByText(/No runs yet/)).toBeTruthy();
    // Not "Schedule: — (manual only)" (v0.8.1 review, F-020-5).
    expect(screen.getByText('Schedule: manual only · Overlap: skip')).toBeTruthy();
    expect(screen.queryByText('Plugin job')).toBeNull(); // the badge is on the jobs list only
  });

  it('shows the instance-scope banner (every page, Q3) but not the cron one', async () => {
    setResponses({
      [JOB]: {
        body: {
          data: {
            ...nightly,
            instance: {
              ...instance,
              cronEnabled: false,
              logStore: { provider: 'strapi-db', scope: 'instance' },
            },
          },
        },
      },
      [RUNS]: { body: { data: [], meta: { nextCursor: null } } },
    });
    await show();
    expect(screen.getByText(/History shown is for this instance only/)).toBeTruthy();
    expect(screen.queryByText(/Cron is disabled/)).toBeNull();
  });

  it('says the job isn’t registered here on 404, with a way back', async () => {
    setResponses({ [JOB]: { status: 404 } });
    await show();
    expect(screen.getByText(/There's no job named nightly-report on this instance/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to jobs' }).getAttribute('href')).toBe('/');
    expect(requests).toEqual([JOB]); // no runs request for a job that isn't there
  });

  it('keeps the job visible when only its runs fail to load', async () => {
    setResponses({ [JOB]: { body: { data: { ...nightly, instance } } }, [RUNS]: { status: 503 } });
    await show();
    expect(screen.getByText('Builds the nightly sales report')).toBeTruthy();
    expect(screen.getByText(/isn't answering/)).toBeTruthy();
  });

  it('opens a run by clicking its row', async () => {
    setResponses({
      [JOB]: { body: { data: { ...nightly, instance } } },
      [RUNS]: {
        body: { data: [run({ runId: 'R9', summary: 'click me' })], meta: { nextCursor: null } },
      },
    });
    await show();
    await userEvent.click(screen.getByText('click me'));
    expect(screen.getByRole('status', { name: 'location' }).textContent).toBe('/runs/R9');
  });
});
