/** @vitest-environment jsdom */
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { instance, line, runDetail } from '../testing/fixtures';
import { renderPage } from '../testing/render';
import { requests, setResponses } from '../testing/strapi-admin';
import { RunDetailPage, splitData } from './RunDetailPage';

const ID = '01M8SBSSTWZQHXETP3K69TX7GH';
const RUN = `/job-runs/runs/${ID}`;
const LOGS = `${RUN}/logs?limit=100`;
const SETTINGS = '/job-runs/settings';
const settings = { body: { data: { instance } } };

const show = async () => {
  renderPage(<RunDetailPage />, { path: `/runs/${ID}`, route: 'runs/:runId' });
  await screen.findByRole('heading', { level: 1 });
  await act(async () => {});
};

beforeEach(() => setResponses({}));

describe('run detail page (UI-030 to UI-039, v0.4.1 wireframe)', () => {
  it('shows the run’s header, facts and error, with its log lines first', async () => {
    setResponses({
      [RUN]: {
        body: {
          data: runDetail({
            status: 'failed',
            trigger: 'manual',
            triggeredBy: 1,
            triggeredByName: 'Alex R.',
            instance: 'reports-worker-eu-west-07.example.internal',
            durationMs: 124,
            timedOutAt: '2026-12-01T17:52:50.000Z',
            error: { name: 'TimeoutError', message: 'job "sync-inventory" didn\'t finish' },
            logCount: 2,
          }),
        },
      },
      [LOGS]: {
        body: {
          data: [
            line(1, { message: 'Fetching orders' }),
            line(2, { source: 'strapi', level: 'warn' }),
          ],
          meta: { nextCursor: null },
        },
      },
      [SETTINGS]: settings,
    });
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Run 01M8SB…X7GH');
    expect(screen.getByRole('link', { name: 'nightly-report' }).getAttribute('href')).toBe(
      '/jobs/nightly-report'
    );
    expect(screen.getByRole('button', { name: 'Copy run ID' })).toBeTruthy();
    // The full run ID as a fact, first (v0.8.1 review, F-030-1).
    const facts = screen.getAllByRole('term').map((term) => term.textContent);
    expect(facts[0]).toBe('Run ID');
    expect(screen.getByText(ID).tagName).toBe('CODE');
    expect(screen.getByText('Timed out')).toBeTruthy();
    expect(screen.getByText('Manual, by Alex R.')).toBeTruthy();
    expect(screen.getByText('reports-worker-eu-west-…')).toBeTruthy();
    expect(screen.getByText('Timed out at')).toBeTruthy();
    expect(screen.getByText('124 ms')).toBeTruthy();
    expect(screen.getByText('TimeoutError')).toBeTruthy();
    expect(screen.getByText(/didn't finish/)).toBeTruthy();
    expect(screen.queryByText('Stack trace')).toBeNull(); // no stack saved
    expect(screen.getByRole('tab', { name: 'Logs (2)' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(screen.getByText('Fetching orders')).toBeTruthy();
    // v0.8.1 review (axe button-name): the error panel can't be closed, so it has no button, and it
    // isn't an assertive live region that interrupts as the run loads.
    const panel = screen
      .getByText('TimeoutError')
      .closest('[data-variant="danger"]') as HTMLElement;
    expect(within(panel).getByText(/didn't finish/)).toBeTruthy();
    expect(within(panel).queryAllByRole('button')).toEqual([]);
    // (The Design System's own shared live region is `role="alert"` too, so look inside the panel.)
    expect(panel.closest('[role="alert"], [role="status"], [aria-live]')).toBeNull();
    expect(panel.querySelector('[role="alert"], [role="status"], [aria-live]')).toBeNull();
    expect(screen.queryAllByRole('button', { name: '' })).toEqual([]);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[1] as HTMLElement).getByText('WARN')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText('strapi')).toBeTruthy();
    expect([...requests].sort()).toEqual([LOGS, RUN, SETTINGS].sort());
  });

  it('opens the stack trace when the run saved one', async () => {
    setResponses({
      [RUN]: {
        body: {
          data: runDetail({
            status: 'failed',
            error: { name: 'Error', message: 'boom', stack: 'Error: boom\n    at job' },
          }),
        },
      },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [SETTINGS]: settings,
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Stack trace' }));
    expect(await screen.findByText(/at job/)).toBeTruthy();
  });

  it('pages log lines forward with Load more, and filters by level and source', async () => {
    setResponses({
      [RUN]: { body: { data: runDetail({ logCount: 3 }) } },
      [LOGS]: { body: { data: [line(1), line(2)], meta: { nextCursor: 'n1' } } },
      [`${RUN}/logs?cursor=n1&limit=100`]: {
        body: { data: [line(3)], meta: { nextCursor: null } },
      },
      [`${RUN}/logs?level=info&level=warn&level=error&limit=100`]: {
        body: { data: [line(7, { message: 'no debug here' })], meta: { nextCursor: null } },
      },
      [`${RUN}/logs?level=info&level=warn&level=error&source=strapi&limit=100`]: {
        body: { data: [], meta: { nextCursor: null } },
      },
      [SETTINGS]: settings,
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('line 3')).toBeTruthy();
    expect(screen.getByText('line 1')).toBeTruthy(); // appended, not replaced
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Debug' }));
    expect(await screen.findByText('no debug here')).toBeTruthy();
    expect(screen.queryByText('line 1')).toBeNull();

    await userEvent.click(screen.getByRole('combobox', { name: 'Source' }));
    await userEvent.click(await screen.findByRole('option', { name: 'strapi' }));
    expect(await screen.findByText(/No log lines were saved/)).toBeTruthy();
  });

  it('says which logs are captured when none were saved, linking to the README (A-12)', async () => {
    setResponses({
      [RUN]: { body: { data: runDetail() } },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
    });
    await show();
    expect(await screen.findByText(/No log lines were saved/)).toBeTruthy();
    expect(screen.getByText(/a logger you connected to the plugin are captured/)).toBeTruthy();
    const link = screen.getByRole('link', { name: /What's captured/ });
    expect(link.getAttribute('href')).toBe(
      'https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/job-runs/README.md#run-logs'
    );
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('keeps at least one level on', async () => {
    setResponses({
      [RUN]: { body: { data: runDetail() } },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [`${RUN}/logs?level=error&limit=100`]: { body: { data: [], meta: { nextCursor: null } } },
      [`${RUN}/logs?level=warn&level=error&limit=100`]: {
        body: { data: [], meta: { nextCursor: null } },
      },
      [`${RUN}/logs?level=info&level=warn&level=error&limit=100`]: {
        body: { data: [], meta: { nextCursor: null } },
      },
      [SETTINGS]: settings,
    });
    await show();
    for (const name of ['Debug', 'Info', 'Warn']) {
      await userEvent.click(screen.getByRole('checkbox', { name }));
    }
    expect(screen.getByRole('checkbox', { name: 'Error' }).hasAttribute('disabled')).toBe(true);
  });

  it('shows a line’s context on request, or why it wasn’t saved', async () => {
    setResponses({
      [RUN]: { body: { data: runDetail() } },
      [LOGS]: {
        body: {
          data: [
            line(1, { context: { orderIds: [1042, 1077] } }),
            line(2, {
              context: { _jobRuns: { contextTooLarge: { bytes: 5120, maxBytes: 4096 } } },
            }),
          ],
          meta: { nextCursor: null },
        },
      },
      [SETTINGS]: settings,
    });
    await show();
    const [first, second] = screen.getAllByRole('button', { name: 'Show context' });
    await userEvent.click(first as HTMLElement);
    expect(screen.getByText(/"orderIds"/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide context' }).getAttribute('aria-expanded')).toBe(
      'true'
    );
    await userEvent.click(second as HTMLElement);
    expect(screen.getByText('context too large (5 KB, over 4 KB)')).toBeTruthy();
  });

  it('warns about dropped log lines, and explains data that was too large', async () => {
    setResponses({
      [RUN]: {
        body: {
          data: runDetail({
            data: {
              _jobRuns: { droppedLogLines: 12, dataTooLarge: { bytes: 20_011, maxBytes: 16_384 } },
            },
          }),
        },
      },
      [LOGS]: { body: { data: [line(1)], meta: { nextCursor: null } } },
      [SETTINGS]: settings,
    });
    await show();
    const dropped = screen.getByText(/12 log lines weren't saved/);
    // Neither notice can be closed (v0.8.1 review, axe button-name): no button, nameless or not.
    const noButton = (text: HTMLElement, variant: string) =>
      expect(
        within(text.closest(`[data-variant="${variant}"]`) as HTMLElement).queryAllByRole('button')
      ).toEqual([]);
    noButton(dropped, 'warning');
    // Above the log table, not below its last row and "Load more" (v0.8.1 review, F-038-2).
    const firstLine = screen.getByText('line 1');
    expect(
      dropped.compareDocumentPosition(firstLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Data' }));
    noButton(await screen.findByText(/it was 19.5 KB, over the 16 KB limit/), 'default');
    expect(screen.queryAllByRole('button', { name: '' })).toEqual([]);
  });

  it('names this instance’s line limit and saved log level in the log notices (wording.md)', async () => {
    const withLogs = {
      body: {
        data: {
          instance,
          logs: {
            minLogLevel: 'info',
            limits: { maxEntriesPerRun: 1000, maxMessageBytes: 8192, maxContextBytes: 4096 },
            batch: { intervalMs: 1000, size: 50 },
          },
        },
      },
    };
    setResponses({
      [RUN]: { body: { data: runDetail({ data: { _jobRuns: { droppedLogLines: 3 } } }) } },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [SETTINGS]: withLogs,
    });
    await show();
    expect(
      await screen.findByText(/3 log lines weren't saved: the run went over the 1,000-line limit/)
    ).toBeTruthy();
    expect(
      screen.getByText(
        "No log lines were saved for this run. Lines below the saved log level (Info) aren't kept."
      )
    ).toBeTruthy();
  });

  it('formats counts with thousands separators (v0.8.1 review, F-035-2)', async () => {
    setResponses({
      [RUN]: {
        body: {
          data: runDetail({ logCount: 1000, data: { _jobRuns: { droppedLogLines: 1234 } } }),
        },
      },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [SETTINGS]: {
        body: {
          data: {
            instance,
            logs: {
              minLogLevel: 'info',
              limits: { maxEntriesPerRun: 10000, maxMessageBytes: 8192, maxContextBytes: 4096 },
              batch: { intervalMs: 1000, size: 50 },
            },
          },
        },
      },
    });
    await show();
    expect(screen.getByRole('tab', { name: 'Logs (1,000)' })).toBeTruthy();
    expect(
      await screen.findByText(
        /1,234 log lines weren't saved: the run went over the 10,000-line limit/
      )
    ).toBeTruthy();
  });

  it('shows the job’s data read-only, without the plugin’s markers', async () => {
    setResponses({
      [RUN]: {
        body: {
          data: runDetail({ data: { orders: 1284, regions: 7, _jobRuns: { droppedLogLines: 1 } } }),
        },
      },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [SETTINGS]: settings,
    });
    await show();
    await userEvent.click(screen.getByRole('tab', { name: 'Data' }));
    const panel = await screen.findByRole('tabpanel');
    await act(async () => {});
    expect(panel.textContent).toContain('"orders": 1284');
    expect(panel.textContent).not.toContain('_jobRuns');
    expect(panel.querySelector('textarea, input, [contenteditable="true"]')).toBeNull(); // read-only
  });

  it('shows markup from a job as text, never as HTML (OWASP A05)', async () => {
    const markup = '<img src=x onerror="alert(1)"><b>bold</b>';
    setResponses({
      [RUN]: {
        body: {
          data: runDetail({
            summary: markup,
            status: 'failed',
            error: { name: 'Error', message: markup },
            data: { note: markup },
          }),
        },
      },
      [LOGS]: { body: { data: [line(1, { message: markup })], meta: { nextCursor: null } } },
      [SETTINGS]: settings,
    });
    const { container } = renderPage(<RunDetailPage />, {
      path: `/runs/${ID}`,
      route: 'runs/:runId',
    });
    await screen.findByRole('heading', { level: 1 });
    await act(async () => {});
    expect(screen.getAllByText(markup)).toHaveLength(3); // summary, error, log line
    expect(container.querySelector('img, b')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Data' }));
    expect((await screen.findByRole('tabpanel')).textContent).toContain('<b>bold</b>');
    expect(container.querySelector('img, b')).toBeNull();
  });

  it('says when a run saved no data', async () => {
    setResponses({
      [RUN]: { body: { data: runDetail({ data: null, logCount: null }) } },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [SETTINGS]: settings,
    });
    await show();
    expect(screen.getByRole('tab', { name: 'Logs' })).toBeTruthy(); // the store can't count
    await userEvent.click(screen.getByRole('tab', { name: 'Data' }));
    expect(await screen.findByText("This run didn't save any data.")).toBeTruthy();
  });

  it('shows the instance-scope banner from /settings, and works without it', async () => {
    setResponses({
      [RUN]: { body: { data: runDetail() } },
      [LOGS]: { body: { data: [], meta: { nextCursor: null } } },
      [SETTINGS]: {
        body: {
          data: {
            instance: { ...instance, runStore: { provider: 'strapi-db', scope: 'instance' } },
          },
        },
      },
    });
    await show();
    expect(screen.getByText(/History shown is for this instance only/)).toBeTruthy();
  });

  it('says the run is gone on 404, and on a malformed run ID (400)', async () => {
    setResponses({ [RUN]: { status: 400 }, [LOGS]: { status: 400 }, [SETTINGS]: settings });
    await show();
    expect(screen.getByText(/There's no run 01M8SBSSTWZQHXETP3K69TX7GH/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to jobs' })).toBeTruthy();
  });
});

describe('splitData', () => {
  it('separates the plugin’s markers from the job’s data', () => {
    expect(splitData({ orders: 3, _jobRuns: { droppedLogLines: 2 } })).toEqual({
      data: { orders: 3 },
      markers: { droppedLogLines: 2 },
    });
    expect(splitData({ _jobRuns: { droppedLogLines: 2 } }).data).toBeNull();
    expect(splitData(null)).toEqual({ data: null, markers: {} });
  });
});
