/** @vitest-environment jsdom */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { run } from '../testing/fixtures';
import { renderPage } from '../testing/render';
import { RunStatus } from './RunStatus';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

/** The tooltip a badge shows on hover (Design System `Tooltip`, a Radix tooltip). */
const tooltipOf = async (badge: string) => {
  await userEvent.hover(screen.getByText(badge));
  return (await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent;
};

describe('derived badges (UI-032; wording.md, v0.8.1 review)', () => {
  it('says how long an abandoned run has had no heartbeat', async () => {
    renderPage(
      <RunStatus run={run({ status: 'running', abandoned: true, heartbeatAt: minutesAgo(7) })} />
    );
    expect(await tooltipOf('Abandoned')).toContain(
      'No heartbeat for 7 min: the instance running it probably stopped.'
    );
  });

  it('formats a long silence with a thousands separator (v0.8.1 review, F-035-2)', async () => {
    renderPage(
      <RunStatus run={run({ status: 'running', abandoned: true, heartbeatAt: minutesAgo(1234) })} />
    );
    expect(await tooltipOf('Abandoned')).toContain('No heartbeat for 1,234 min');
  });

  it('says when a run that is still going timed out', async () => {
    renderPage(
      <RunStatus
        run={run({ status: 'running', overdueAfterTimeout: true, timedOutAt: minutesAgo(5) })}
      />
    );
    expect(await tooltipOf("Didn't stop after timeout")).toContain(
      "It timed out 5 minutes ago and is still running: the job doesn't check ctx.signal."
    );
  });
});
