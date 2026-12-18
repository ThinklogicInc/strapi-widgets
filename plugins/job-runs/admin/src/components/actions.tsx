import { Button } from '@strapi/design-system';
import { Play } from '@strapi/icons';
import { useNotification, useRBAC } from '@strapi/strapi/admin';
import { useCallback, useRef, useState } from 'react';
import { useHref } from 'react-router-dom';

import { type ActionResult, useAction } from '../api/useApi';
import { PERMISSIONS } from '../permissions';
import { PLUGIN_ID } from '../pluginId';
import { useT } from '../utils/useT';

/**
 * Whether the signed-in admin has the `trigger` permission (UI-050). Only hides the buttons: the
 * server checks the permission on every action anyway (spec §11).
 */
export const useCanTrigger = () => {
  const { allowedActions, isLoading } = useRBAC(PERMISSIONS.trigger);
  return !isLoading && allowedActions.canTrigger === true;
};

/** The wording for an action's outcome; maintenance has its own for "started" and "running". */
type Kind = 'runNow' | 'maintenance';

/**
 * Shows the notification for an action's result (v0.4.1 wording): "Run started" with a link to
 * the run, or the refusal's own message. Never shows server details beyond the reason.
 */
export const useActionNotice = () => {
  const t = useT();
  const { toggleNotification } = useNotification();
  // An admin URL (with Strapi's base path): the notification's link is a plain anchor.
  const runs = useHref(`/plugins/${PLUGIN_ID}/runs`);

  return useCallback(
    (result: ActionResult, job: string, kind: Kind = 'runNow') => {
      const link = (runId: string | null) =>
        runId
          ? {
              url: `${runs}/${encodeURIComponent(runId)}`,
              label: t('runNow.openRun', 'Open the run'),
            }
          : undefined;
      if (result.ok) {
        toggleNotification({
          type: 'success',
          message:
            kind === 'maintenance'
              ? t('maintenance.started', 'Maintenance started.')
              : t('runNow.started', 'Run started.'),
          link: link(result.runId),
        });
        return;
      }
      const values = { job };
      const notice = (type: 'warning' | 'danger', message: string, runId: string | null = null) =>
        toggleNotification({ type, message, link: link(runId) });

      if (result.status === 409 && result.reason === 'running') {
        return notice(
          'warning',
          kind === 'maintenance'
            ? t('maintenance.running', 'Maintenance is already running.')
            : t('runNow.running', '{job} is already running on this instance.', values),
          result.runId
        );
      }
      if (result.status === 409 && result.reason === 'locked') {
        return notice(
          'warning',
          t('runNow.locked', '{job} is running on another instance.', values)
        );
      }
      if (result.status === 409 && result.reason === 'lock-capacity') {
        return notice(
          'warning',
          t('runNow.lockCapacity', 'Too many singleton jobs are running right now.')
        );
      }
      if (result.status === 503 && result.reason === 'lock-failed') {
        return notice(
          'danger',
          t('runNow.lockFailed', "{job} didn't start: its lock couldn't be taken.", values)
        );
      }
      if (result.status === 503 && result.reason === 'shutting-down') {
        return notice(
          'warning',
          t('runNow.shuttingDown', "{job} didn't start: this instance is shutting down.", values)
        );
      }
      if (result.status === 404) {
        return notice(
          'danger',
          t('notFound.job', "There's no job named {name} on this instance.", { name: job })
        );
      }
      if (result.status === 403) {
        return notice('danger', t('runNow.forbidden', "You don't have permission to start runs."));
      }
      if (result.status === 503) {
        return notice('danger', t('error.unavailable', "The run store isn't answering."));
      }
      return notice('danger', t('runNow.failed', "{job} couldn't be started. Try again.", values));
    },
    [runs, t, toggleNotification]
  );
};

/**
 * "Run now" (UI-021): only with `trigger`. Starts a run with trigger `manual`; one request at a
 * time, so a double click can't start two runs. `onStarted` gets the new run's ID.
 */
export const RunNowButton = ({
  job,
  onStarted,
  variant = 'default',
}: {
  job: string;
  onStarted?: (runId: string) => void;
  variant?: 'default' | 'secondary';
}) => {
  const t = useT();
  const canTrigger = useCanTrigger();
  const start = useAction();
  const notify = useActionNotice();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  if (!canTrigger) return null;

  const run = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const result = await start(`/jobs/${encodeURIComponent(job)}/trigger`);
    inFlight.current = false;
    setBusy(false);
    notify(result, job);
    if (result.ok) onStarted?.(result.runId);
  };

  return (
    <Button variant={variant} startIcon={<Play />} loading={busy} disabled={busy} onClick={run}>
      {t('action.runNow', 'Run now')}
    </Button>
  );
};
