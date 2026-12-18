/** @vitest-environment jsdom */
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Instance, JobsResponse, RunSummary } from '../api/types';
import { renderPage } from '../testing/render';
import { requests, setResponses } from '../testing/strapi-admin';
import { JobsListPage } from './JobsListPage';

const instance: Instance = {
  host: 'reports-worker-eu-west-07.example.internal',
  cronEnabled: true,
  runStore: { provider: 'strapi-db', scope: 'shared' },
  logStore: { provider: 'strapi-db', scope: 'shared' },
  lock: { provider: 'postgres-advisory' },
  unprotectedSingletons: false,
};

const run = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  runId: '01M8SBSSTWZQHXETP3K69TX7GH',
  jobName: 'nightly-report',
  status: 'succeeded',
  trigger: 'schedule',
  triggeredBy: null,
  triggeredByName: null,
  instance: 'strapi-a',
  startedAt: new Date(Date.now() - 9 * 60_000).toISOString(),
  finishedAt: new Date().toISOString(),
  heartbeatAt: new Date().toISOString(),
  timedOutAt: null,
  durationMs: 2,
  summary: null,
  error: null,
  abandoned: false,
  overdueAfterTimeout: false,
  ...overrides,
});

const job = (name: string, extra: Partial<JobsResponse['jobs'][number]> = {}) => ({
  name,
  description: null,
  schedule: null,
  singleton: false,
  overlap: 'skip' as const,
  timeoutMs: null,
  retention: null,
  internal: false,
  lastRun: null,
  ...extra,
});

const answer = (body: JobsResponse) => setResponses({ '/job-runs/jobs': { body: { data: body } } });
const show = async () => {
  renderPage(<JobsListPage />);
  await screen.findByRole('heading', { level: 1 });
  await act(async () => {});
};

beforeEach(() => setResponses({}));

describe('jobs list page (UI-010, v0.4.1 wireframe)', () => {
  it('lists each job with its schedule in words, latest run, status and duration', async () => {
    answer({
      instance,
      jobs: [
        job('nightly-report', {
          description: 'Builds the nightly sales report',
          schedule: '0 0 2 * * *',
          singleton: true,
          lastRun: run(),
        }),
        job('sync-inventory', {
          schedule: '0 */15 * * * *',
          lastRun: run({
            status: 'failed',
            durationMs: 124,
            error: { name: 'TimeoutError', message: 'slow' },
          }),
        }),
        job('import-feed'),
      ],
    });
    await show();
    expect(requests).toEqual(['/job-runs/jobs']);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const nightly = within(rows[0] as HTMLElement);
    expect(nightly.getByRole('link', { name: 'nightly-report' }).getAttribute('href')).toBe(
      '/jobs/nightly-report'
    );
    expect(nightly.getByText('Singleton')).toBeTruthy();
    expect(nightly.getByText('Builds the nightly sales report')).toBeTruthy();
    expect(nightly.getByText('Daily at 02:00')).toBeTruthy();
    expect(nightly.getByText('9 minutes ago')).toBeTruthy();
    expect(nightly.getByText('Succeeded')).toBeTruthy();
    expect(nightly.getByText('2 ms')).toBeTruthy();
    const sync = within(rows[1] as HTMLElement);
    expect(sync.getByText('Every 15 minutes')).toBeTruthy();
    expect(sync.getByText('Failed')).toBeTruthy();
    expect(sync.getByText('Timed out')).toBeTruthy();
    const feed = within(rows[2] as HTMLElement);
    expect(feed.getByText('— (manual only)')).toBeTruthy();
    expect(feed.getByText('Never')).toBeTruthy();
    expect(
      screen.getByText(/3 jobs · this instance: reports-worker-eu-west-… \(cron on\)/)
    ).toBeTruthy();
  });

  it('explains the "Plugin job" badge in a tooltip (v0.8.1 review, F-016-1)', async () => {
    answer({ instance, jobs: [job('job-runs:maintenance', { internal: true })] });
    await show();
    await userEvent.hover(screen.getByText('Plugin job'));
    expect((await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent).toContain(
      'Registered by the Job Runs plugin.'
    );
  });

  it("counts only app jobs, not the plugin's own (v0.8.1 review, N-1 and F-016-2)", async () => {
    answer({
      instance,
      jobs: [job('job-runs:maintenance', { internal: true }), job('a-job'), job('b-job')],
    });
    await show();
    expect(screen.getByText(/^2 jobs · /)).toBeTruthy();
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(3);
    expect(screen.queryByText('No jobs yet.')).toBeNull();
  });

  it('shows "No jobs yet" when only plugin jobs exist, and still lists them (F-051-3)', async () => {
    answer({ instance, jobs: [job('job-runs:maintenance', { internal: true })] });
    await show();
    expect(screen.getByText('No jobs yet.')).toBeTruthy();
    expect(screen.getByText(/^0 jobs · /)).toBeTruthy();
    // The code in the hint is set in monospace.
    const code = Array.from(document.querySelectorAll('code'), (element) => element.textContent);
    expect(code).toEqual([
      'strapi.plugin("job-runs").service("registry").register(…)',
      'register()',
      'bootstrap()',
    ]);
    expect(screen.getByText(/^Register one with/).textContent).toBe(
      'Register one with strapi.plugin("job-runs").service("registry").register(…) in your app\'s register() or bootstrap().'
    );
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByText('Plugin job')).toBeTruthy();
  });

  it('shows only the empty state, without a table, when no job exists at all', async () => {
    answer({ instance, jobs: [] });
    await show();
    expect(screen.getByText('No jobs yet.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('links to the settings page from its header (UI-015)', async () => {
    answer({ jobs: [], instance });
    await show();
    const link = screen.getByRole('link', { name: 'Settings' });
    expect(link.getAttribute('href')).toBe('/settings/job-runs');
    await userEvent.click(link);
    expect(screen.getByLabelText('location').textContent).toBe('/settings/job-runs');
  });

  it('shows the banners that apply, and lets them be closed', async () => {
    answer({
      instance: {
        ...instance,
        cronEnabled: false,
        runStore: { provider: 'strapi-db', scope: 'instance' },
        unprotectedSingletons: true,
      },
      jobs: [job('a-job')],
    });
    await show();
    expect(screen.getByText(/History shown is for this instance only/)).toBeTruthy();
    expect(screen.getByText(/Cron is disabled on this instance/)).toBeTruthy();
    expect(screen.getByText(/Singleton jobs aren't protected/)).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' })[0] as HTMLElement);
    expect(screen.queryByText(/History shown is for this instance only/)).toBeNull();
  });

  it('shows no banners when nothing calls for one', async () => {
    answer({ instance, jobs: [job('a-job')] });
    await show();
    expect(screen.queryByText(/History shown is for this instance only/)).toBeNull();
    expect(screen.queryByText(/Cron is disabled/)).toBeNull();
    expect(screen.queryByText(/Singleton jobs aren't protected/)).toBeNull();
  });

  it('explains how to register a job when there are none', async () => {
    answer({ instance, jobs: [] });
    await show();
    expect(screen.getByText(/No jobs yet/)).toBeTruthy();
  });

  it('links the empty state to the README, opening in a new tab (states.md, from 1.0.0)', async () => {
    answer({ instance, jobs: [] });
    await show();
    const link = screen.getByRole('link', { name: /How to register jobs/ });
    expect(link.getAttribute('href')).toBe(
      'https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/README.md#quick-start'
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noreferrer');
  });

  it('shows no README link once an app job exists', async () => {
    answer({ instance, jobs: [job('a-job')] });
    await show();
    expect(screen.queryByRole('link', { name: /How to register jobs/ })).toBeNull();
  });

  it('shows Strapi’s no-permission page on 403', async () => {
    setResponses({ '/job-runs/jobs': { status: 403 } });
    await show();
    expect(screen.getByText(/don't have the permissions/)).toBeTruthy();
  });

  it('says the store isn’t answering on 503, and retries', async () => {
    setResponses({ '/job-runs/jobs': { status: 503 } });
    await show();
    expect(screen.getByText(/isn't answering/)).toBeTruthy();
    answer({ instance, jobs: [job('a-job')] });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: 'a-job' })).toBeTruthy();
  });

  it('shows a generic error, without details, for anything else', async () => {
    setResponses({ '/job-runs/jobs': { status: 500 } });
    await show();
    expect(screen.getByText(/Couldn't load this page/)).toBeTruthy();
  });

  it('opens the job from its link, or by clicking anywhere on its row', async () => {
    answer({ instance, jobs: [job('a-job', { description: 'Does a thing' })] });
    await show();
    expect(screen.getByRole('link', { name: 'a-job' }).getAttribute('href')).toBe('/jobs/a-job');
    await userEvent.click(screen.getByText('Does a thing'));
    expect(screen.getByRole('status', { name: 'location' }).textContent).toBe('/jobs/a-job');
  });
});
