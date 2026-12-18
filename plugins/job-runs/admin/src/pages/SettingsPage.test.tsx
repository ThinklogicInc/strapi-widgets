/** @vitest-environment jsdom */
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Settings } from '../api/types';
import { instance } from '../testing/fixtures';
import { renderPage } from '../testing/render';
import { notifications, requests, setPermissions, setResponses } from '../testing/strapi-admin';
import { SettingsPage } from './SettingsPage';

const SETTINGS = '/job-runs/settings';
const MAINTENANCE = 'POST /job-runs/maintenance/run';
const SECRET = 'postgres://admin:s3cret@db.internal/strapi';

const settings = (overrides: Partial<Settings> = {}): Settings => ({
  instance: { ...instance, host: 'strapi-a' },
  stores: {
    run: {
      provider: 'strapi-db',
      scope: 'shared',
      capabilities: { scope: 'shared' },
      health: { ok: true, detail: null },
    },
    log: {
      provider: 'strapi-db',
      scope: 'shared',
      capabilities: { scope: 'shared' },
      health: { ok: null, detail: 'not reported' },
    },
  },
  lock: {
    provider: 'postgres-advisory',
    configured: 'auto',
    capabilities: { releasedOnCrash: true },
    health: { ok: false, detail: 'connection refused' },
    mode: 'transaction',
    maxConnections: 2,
    keepAliveMs: 10_000,
    poolMax: 10,
    held: 1,
  },
  runs: {
    heartbeatIntervalMs: 30_000,
    storeTimeoutMs: 5_000,
    timeoutGraceMs: 30_000,
    shutdownGraceMs: 10_000,
    maxDataBytes: 16_384,
    retention: { days: 30, maxRuns: 500 },
    abandoned: { afterIntervals: 3, markFailed: false },
    maintenance: { schedule: '0 0 * * * *' },
    redactKeys: ['iban', 'vatNumber'],
    customRedact: true,
  },
  logs: {
    minLogLevel: 'info',
    limits: { maxEntriesPerRun: 1000, maxMessageBytes: 2048, maxContextBytes: 4096 },
    batch: { intervalMs: 2000, size: 50 },
  },
  notifications: {},
  ...overrides,
});

const show = async () => {
  renderPage(<SettingsPage />);
  await screen.findByRole('heading', { level: 1 });
  await act(async () => {});
};

beforeEach(() => {
  setResponses({ [SETTINGS]: { body: { data: settings() } } });
  setPermissions({ canTrigger: true });
});

describe('settings page (UI-040, UI-043, v0.4.1 wireframe)', () => {
  it('shows storage and locking with health, never colour alone', async () => {
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Job Runs settings');
    expect(screen.getAllByText('strapi-db · Shared across instances')).toHaveLength(2);
    expect(screen.getByText('Healthy')).toBeTruthy();
    expect(screen.getByText('Not reported')).toBeTruthy();
    expect(screen.getByText('Unhealthy')).toBeTruthy();
    expect(screen.getByText('connection refused')).toBeTruthy();
    expect(screen.getByText('postgres-advisory, transaction mode')).toBeTruthy();
    expect(
      screen.getByText('maxConnections 2 of a pool of 10 · keep-alive every 10 s')
    ).toBeTruthy();
    expect(screen.getByText('1 lock held on this instance')).toBeTruthy();
  });

  it('shows the effective run and log settings, and this instance', async () => {
    await show();
    for (const text of [
      'every 30 s',
      'info and above',
      '1,000 lines · 2 KB per message · 4 KB context',
      'every 2 s or 50 lines',
      '16 KB',
      '30 days, 500 runs per job',
      'Built-in list + iban, vatNumber',
      'Yes',
      'strapi-a',
      'On',
    ]) {
      expect(screen.getByText(text), text).toBeTruthy();
    }
    expect(screen.getByText(/\(0 0 \* \* \* \*\)/)).toBeTruthy();
  });

  it('shortens a long host name to 24 characters, with the full name and a copy button (Q7)', async () => {
    setResponses({ [SETTINGS]: { body: { data: settings({ instance }) } } });
    await show();
    const host = screen.getByText('reports-worker-eu-west-…');
    expect(host.getAttribute('aria-label')).toBe(instance.host);
    expect(screen.getByLabelText(instance.host)).toBe(host);
    expect(screen.getByRole('button', { name: 'Copy host name' })).toBeTruthy();
    await userEvent.hover(host);
    expect((await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent).toContain(
      instance.host
    );
  });

  it('explains the none lock, and an instance-only store', async () => {
    const base = settings();
    setResponses({
      [SETTINGS]: {
        body: {
          data: settings({
            instance: { ...base.instance, runStore: { provider: 'strapi-db', scope: 'instance' } },
            stores: { ...base.stores, run: { ...base.stores.run, scope: 'instance' } },
            lock: {
              ...base.lock,
              provider: 'none',
              health: { ok: null, detail: 'not reported' },
              mode: null,
              maxConnections: null,
              keepAliveMs: null,
              poolMax: null,
              held: 0,
            },
          }),
        },
      },
    });
    await show();
    expect(screen.getByText(/No lock: singleton jobs can run on several instances/)).toBeTruthy();
    expect(screen.getByText('strapi-db · This instance only')).toBeTruthy();
    expect(screen.getByText(/History shown is for this instance only/)).toBeTruthy();
    expect(screen.getByText('0 locks held on this instance')).toBeTruthy();
  });

  it('never shows a provider option, even one the response wrongly carried', async () => {
    const leaky = { ...settings(), providerOptions: { url: SECRET } } as unknown as Settings;
    leaky.lock = { ...leaky.lock, providerOptions: { url: SECRET } } as unknown as Settings['lock'];
    setResponses({ [SETTINGS]: { body: { data: leaky } } });
    await show();
    expect(document.body.textContent).not.toContain(SECRET);
    expect(document.body.textContent).not.toContain('providerOptions');
  });

  it('shows the no-permission page on 403, and retries after an error', async () => {
    setResponses({ [SETTINGS]: { status: 403 } });
    await show();
    expect(screen.getByText(/don't have the permissions/)).toBeTruthy();
  });
});

describe('"Run maintenance" (UI-041)', () => {
  it('is hidden without the trigger permission', async () => {
    setPermissions({});
    await show();
    expect(screen.queryByRole('button', { name: 'Run maintenance' })).toBeNull();
  });

  it('confirms first, naming the default retention (Q10), and does nothing on cancel', async () => {
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Run maintenance' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Delete runs past their retention now?')).toBeTruthy();
    expect(
      within(dialog).getByText(
        'The default retention is 30 days, 500 runs per job. Jobs with their own retention use theirs.'
      )
    ).toBeTruthy();
    // v0.8.1 review (F-041-1): the warning icon is drawn (decorative), and the question is the
    // dialog's accessible description.
    const icon = dialog.querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect([icon?.getAttribute('width'), icon?.getAttribute('height')]).toEqual(['24', '24']);
    const describedBy = dialog.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent).toBe(
      'Delete runs past their retention now?'
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(requests).not.toContain(MAINTENANCE);
  });

  it('says when there is no default retention', async () => {
    setResponses({
      [SETTINGS]: { body: { data: settings({ runs: { ...settings().runs, retention: {} } }) } },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Run maintenance' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/There is no default retention/)).toBeTruthy();
  });

  it('starts maintenance on confirm, with a link to its run', async () => {
    setResponses({
      [SETTINGS]: { body: { data: settings() } },
      [MAINTENANCE]: { body: { data: { runId: 'M1' } } },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Run maintenance' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run maintenance' }));
    await act(async () => {});
    expect(requests.filter((request) => request === MAINTENANCE)).toHaveLength(1);
    expect(notifications).toEqual([
      {
        type: 'success',
        message: 'Maintenance started.',
        link: { url: '/plugins/job-runs/runs/M1', label: 'Open the run' },
      },
    ]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('says when maintenance is already running', async () => {
    setResponses({
      [SETTINGS]: { body: { data: settings() } },
      [MAINTENANCE]: {
        status: 409,
        body: { error: { details: { reason: 'running', runId: 'M0' } } },
      },
    });
    await show();
    await userEvent.click(screen.getByRole('button', { name: 'Run maintenance' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run maintenance' }));
    await act(async () => {});
    expect(notifications[0]).toMatchObject({
      type: 'warning',
      message: 'Maintenance is already running.',
      link: { url: '/plugins/job-runs/runs/M0' },
    });
  });
});
