import { Box, Button, Dialog, Flex, Grid, Status, Typography } from '@strapi/design-system';
import { CheckCircle, CrossCircle, Minus, Play, WarningCircle } from '@strapi/icons';
import { Layouts, Page } from '@strapi/strapi/admin';
import { type ReactNode, useRef, useState } from 'react';

import type { Health, LockSettings, RunSettings, Settings, StoreSettings } from '../api/types';
import { useAction, useApi } from '../api/useApi';
import { useActionNotice, useCanTrigger } from '../components/actions';
import { Banners } from '../components/Banners';
import { PageState } from '../components/PageState';
import { Shortened } from '../components/Shortened';
import { bytes, cut, duration, scheduleInWords } from '../utils/format';
import { type T, useT } from '../utils/useT';

/** The maintenance job's name (server `MAINTENANCE_JOB`), for its messages. */
const MAINTENANCE_JOB = 'job-runs:maintenance';

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <Box background="neutral0" padding={6} shadow="tableShadow" hasRadius>
    <Flex direction="column" alignItems="stretch" gap={4}>
      <Typography variant="delta" tag="h2">
        {title}
      </Typography>
      <Grid.Root gap={4} tag="dl">
        {children}
      </Grid.Root>
    </Flex>
  </Box>
);

const Row = ({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) => (
  <Grid.Item col={wide ? 12 : 6} s={12} direction="column" alignItems="flex-start" gap={1}>
    <Typography variant="sigma" textColor="neutral600" tag="dt">
      {label}
    </Typography>
    <Box tag="dd">{children}</Box>
  </Grid.Item>
);

/** A provider's health as an icon and a word (never colour alone), with its detail if any. */
const HealthStatus = ({ health, t }: { health: Health; t: T }) => {
  const [variant, icon, text] =
    health.ok === true
      ? (['success', <CheckCircle key="i" aria-hidden />, t('health.ok', 'Healthy')] as const)
      : health.ok === false
        ? ([
            'danger',
            <CrossCircle key="i" aria-hidden />,
            t('health.failed', 'Unhealthy'),
          ] as const)
        : ([
            'neutral',
            <Minus key="i" aria-hidden />,
            t('health.notReported', 'Not reported'),
          ] as const);
  return (
    <Flex gap={2} alignItems="center" wrap="wrap">
      <Status variant={variant} size="S">
        <Flex gap={1} alignItems="center">
          {icon}
          <Typography variant="omega" fontWeight="bold">
            {text}
          </Typography>
        </Flex>
      </Status>
      {health.ok === false && health.detail && (
        <Typography variant="pi" textColor="neutral600">
          {health.detail}
        </Typography>
      )}
    </Flex>
  );
};

const scopeText = (store: StoreSettings, t: T) =>
  store.scope === 'instance'
    ? t('settings.scope.instance', 'This instance only')
    : t('settings.scope.shared', 'Shared across instances');

const Store = ({ store, t }: { store: StoreSettings; t: T }) => (
  <Flex direction="column" alignItems="flex-start" gap={1}>
    <Typography>
      {store.provider} · {scopeText(store, t)}
    </Typography>
    <HealthStatus health={store.health} t={t} />
  </Flex>
);

/** UI-043: the resolved lock, its limits and the locks held now; never its options. */
const Lock = ({ lock, t }: { lock: LockSettings; t: T }) => {
  if (lock.provider === null) {
    return <Typography>{t('settings.lock.notReady', 'Not started yet')}</Typography>;
  }
  const details: string[] = [];
  if (lock.maxConnections !== null && lock.poolMax !== null) {
    details.push(
      t('settings.lock.connections', 'maxConnections {max} of a pool of {pool}', {
        max: lock.maxConnections,
        pool: lock.poolMax,
      })
    );
  }
  if (lock.keepAliveMs !== null) {
    details.push(
      t('settings.lock.keepAlive', 'keep-alive every {interval}', {
        interval: duration(lock.keepAliveMs),
      })
    );
  }
  return (
    <Flex direction="column" alignItems="flex-start" gap={1}>
      <Typography>
        {lock.mode
          ? t('settings.lock.withMode', '{provider}, {mode} mode', {
              provider: lock.provider,
              mode: lock.mode,
            })
          : lock.provider}
      </Typography>
      <HealthStatus health={lock.health} t={t} />
      {lock.provider === 'none' && (
        <Typography textColor="neutral600">
          {t('settings.lock.none', 'No lock: singleton jobs can run on several instances at once.')}
        </Typography>
      )}
      {details.length > 0 && <Typography textColor="neutral600">{details.join(' · ')}</Typography>}
      {lock.held !== null && (
        <Typography textColor="neutral600">
          {t('settings.lock.held', '{count} locks held on this instance', { count: lock.held })}
        </Typography>
      )}
    </Flex>
  );
};

/** "30 days, 500 runs per job", or that the default keeps everything. */
export const retentionText = (retention: RunSettings['retention'], t: T) => {
  const parts: string[] = [];
  if (retention.days !== undefined) {
    parts.push(t('job.retentionDays', '{days} days', { days: retention.days }));
  }
  if (retention.maxRuns !== undefined) {
    parts.push(t('settings.retentionRuns', '{runs} runs per job', { runs: retention.maxRuns }));
  }
  return parts.length > 0 ? parts.join(', ') : t('settings.retentionNone', 'Keeps everything');
};

/**
 * "Run maintenance" (UI-041): only with `trigger`, after a confirmation that says which default
 * retention it applies (owner 2026-12-02; Q10 at v0.8.1).
 */
const MaintenanceButton = ({ retention, t }: { retention: RunSettings['retention']; t: T }) => {
  const canTrigger = useCanTrigger();
  const start = useAction();
  const notify = useActionNotice();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  if (!canTrigger) return null;

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const result = await start('/maintenance/run');
    inFlight.current = false;
    setBusy(false);
    setOpen(false);
    notify(result, MAINTENANCE_JOB, 'maintenance');
  };

  const hasDefault = retention.days !== undefined || retention.maxRuns !== undefined;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger>
        <Button startIcon={<Play />} loading={busy}>
          {t('action.runMaintenance', 'Run maintenance')}
        </Button>
      </Dialog.Trigger>
      <Dialog.Content>
        <Dialog.Header>{t('action.runMaintenance', 'Run maintenance')}</Dialog.Header>
        {/*
          Design System 2.2.4 draws Body's `icon` only when its children are a string, so the icon
          and the description are laid out here as Body would (v0.8.1 review, F-041-1): a 24 px icon
          above the text, centred. Dialog.Description is the dialog's accessible description.
        */}
        <Dialog.Body textAlign="center">
          <WarningCircle width={24} height={24} fill="danger600" aria-hidden />
          <Flex direction="column" gap={2}>
            <Dialog.Description>
              {t('maintenance.confirm', 'Delete runs past their retention now?')}
            </Dialog.Description>
            <Typography textColor="neutral600">
              {hasDefault
                ? t(
                    'maintenance.confirmDetail',
                    'The default retention is {retention}. Jobs with their own retention use theirs.',
                    { retention: retentionText(retention, t) }
                  )
                : t(
                    'maintenance.confirmNoDefault',
                    'There is no default retention, so only jobs with their own retention lose runs.'
                  )}
            </Typography>
          </Flex>
        </Dialog.Body>
        <Dialog.Footer>
          <Dialog.Cancel>
            <Button variant="tertiary">{t('action.cancel', 'Cancel')}</Button>
          </Dialog.Cancel>
          <Button variant="danger-light" loading={busy} onClick={confirm}>
            {t('action.runMaintenance', 'Run maintenance')}
          </Button>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog.Root>
  );
};

/**
 * The read-only settings page (UI-040, UI-043; v0.4.1 wireframe), in Strapi's Settings menu and
 * linked from the jobs list header (UI-015). It shows the fields of `GET /settings`, which the
 * server builds from an allow-list: provider options never reach the browser.
 */
export const SettingsPage = () => {
  const t = useT();
  const { state, reload } = useApi<Settings>('/settings');
  const title = t('settings.title', 'Job Runs settings');
  const subtitle = t(
    'settings.subtitle',
    'Read-only: change these in config/plugins.ts and restart.'
  );

  if (state.status !== 'ok') {
    return (
      <Page.Main>
        <Page.Title>{title}</Page.Title>
        <Layouts.Header title={title} subtitle={subtitle} />
        <Layouts.Content>
          <PageState state={state} notFound={title} onRetry={reload} />
        </Layouts.Content>
      </Page.Main>
    );
  }

  const { instance, stores, lock, runs, logs } = state.data;
  const level = t(`log.level.${logs.minLogLevel}`, logs.minLogLevel);
  const schedule = scheduleInWords(runs.maintenance.schedule);
  return (
    <Page.Main>
      <Page.Title>{title}</Page.Title>
      <Layouts.Header
        title={title}
        subtitle={subtitle}
        primaryAction={<MaintenanceButton retention={runs.retention} t={t} />}
      />
      <Layouts.Content>
        <Flex direction="column" gap={4} alignItems="stretch">
          <Banners instance={instance} withCron />
          <Section title={t('settings.storage', 'Storage and locking')}>
            <Row label={t('settings.runStore', 'Run store')}>
              <Store store={stores.run} t={t} />
            </Row>
            <Row label={t('settings.logStore', 'Log store')}>
              <Store store={stores.log} t={t} />
            </Row>
            <Row label={t('settings.lock', 'Lock')} wide>
              <Lock lock={lock} t={t} />
            </Row>
          </Section>
          <Section title={t('settings.runsAndLogs', 'Runs and logs')}>
            <Row label={t('settings.heartbeat', 'Heartbeat')}>
              <Typography>
                {t('settings.every', 'every {interval}', {
                  interval: duration(runs.heartbeatIntervalMs),
                })}
              </Typography>
            </Row>
            <Row label={t('settings.storeTimeout', 'Store timeout')}>
              <Typography>{duration(runs.storeTimeoutMs)}</Typography>
            </Row>
            <Row label={t('settings.minLogLevel', 'Saved log level')}>
              <Typography>
                {t('settings.levelAndAbove', '{level} and above', { level: level.toLowerCase() })}
              </Typography>
            </Row>
            <Row label={t('settings.logLimits', 'Log limits')}>
              <Typography>
                {t(
                  'settings.logLimitsValue',
                  '{lines, number} lines · {message} per message · {context} context',
                  {
                    lines: logs.limits.maxEntriesPerRun,
                    message: bytes(logs.limits.maxMessageBytes),
                    context: bytes(logs.limits.maxContextBytes),
                  }
                )}
              </Typography>
            </Row>
            <Row label={t('settings.logBatch', 'Log batches')}>
              <Typography>
                {t('settings.logBatchValue', 'every {interval} or {size, number} lines', {
                  interval: duration(logs.batch.intervalMs),
                  size: logs.batch.size,
                })}
              </Typography>
            </Row>
            <Row label={t('settings.dataLimit', 'Data limit')}>
              <Typography>{bytes(runs.maxDataBytes)}</Typography>
            </Row>
            <Row label={t('settings.retention', 'Retention')}>
              <Typography>{retentionText(runs.retention, t)}</Typography>
            </Row>
            <Row label={t('settings.maintenance', 'Maintenance')}>
              <Typography>
                {schedule
                  ? `${schedule} (${runs.maintenance.schedule})`
                  : runs.maintenance.schedule}
              </Typography>
            </Row>
            <Row label={t('settings.redactKeys', 'Sensitive keys')}>
              <Typography>
                {runs.redactKeys.length > 0
                  ? t('settings.redactKeysPlus', 'Built-in list + {keys}', {
                      keys: runs.redactKeys.join(', '),
                    })
                  : t('settings.redactKeysBuiltIn', 'Built-in list')}
              </Typography>
            </Row>
            <Row label={t('settings.customRedact', 'Custom redact function')}>
              <Typography>
                {runs.customRedact ? t('settings.yes', 'Yes') : t('settings.no', 'No')}
              </Typography>
            </Row>
          </Section>
          <Section title={t('settings.instance', 'This instance')}>
            <Row label={t('settings.host', 'Host')}>
              <Shortened
                value={instance.host}
                shown={cut(instance.host, 24)}
                copyLabel={t('copy.instance', 'Copy host name')}
              />
            </Row>
            <Row label={t('settings.cron', 'Cron')}>
              <Typography>
                {instance.cronEnabled ? t('settings.on', 'On') : t('settings.off', 'Off')}
              </Typography>
            </Row>
          </Section>
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};

export default SettingsPage;
