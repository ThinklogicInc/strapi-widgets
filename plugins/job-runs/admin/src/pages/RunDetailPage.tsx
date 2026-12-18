import {
  Accordion,
  Box,
  Flex,
  Grid,
  Tabs,
  Typography,
  VisuallyHidden,
} from '@strapi/design-system';
import { Layouts, Page } from '@strapi/strapi/admin';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';

import type { RunDetail, Settings } from '../api/types';
import { useApi } from '../api/useApi';
import { POLL_INTERVAL_MS, usePolling } from '../api/usePolling';
import { Banners } from '../components/Banners';
import { CopyButton } from '../components/CopyButton';
import { LogViewer } from '../components/LogViewer';
import { Mono } from '../components/Mono';
import { Notice } from '../components/Notice';
import { PageState } from '../components/PageState';
import { RunStatus } from '../components/RunStatus';
import { Shortened } from '../components/Shortened';
import { absoluteTime, bytes, cut, shortRunId } from '../utils/format';
import { type T, useT } from '../utils/useT';
import { BackLink, triggerText } from './JobDetailPage';
import { runDuration } from './JobsListPage';

interface Markers {
  dataTooLarge?: { bytes: number; maxBytes: number };
  droppedLogLines?: number;
}

/**
 * A run's `data` split into what the job saved and the plugin's `_jobRuns` markers (ADR-0010
 * B16): the markers aren't data, each has its own notice.
 */
export const splitData = (data: RunDetail['data']) => {
  if (!data) return { data: null, markers: {} as Markers };
  const { _jobRuns, ...rest } = data as Record<string, unknown> & { _jobRuns?: Markers };
  return { data: Object.keys(rest).length > 0 ? rest : null, markers: _jobRuns ?? {} };
};

const Fact = ({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) => (
  <Grid.Item col={wide ? 12 : 6} s={12} direction="column" alignItems="flex-start" gap={1}>
    <Typography variant="sigma" textColor="neutral600" tag="dt">
      {label}
    </Typography>
    <Typography tag="dd">{children}</Typography>
  </Grid.Item>
);

/**
 * UI-030: two columns. The full run ID gets its own row at the top (the header shows it shortened,
 * F-030-1); Summary takes a whole row when "Timed out at" would otherwise leave it alone (F-030-2).
 */
const Facts = ({ run, t }: { run: RunDetail; t: T }) => (
  <Box background="neutral0" padding={6} shadow="tableShadow" hasRadius>
    <Grid.Root gap={4} tag="dl">
      <Fact label={t('facts.runId', 'Run ID')} wide>
        <Mono>{run.runId}</Mono>
      </Fact>
      <Fact label={t('facts.started', 'Started')}>{absoluteTime(run.startedAt)}</Fact>
      <Fact label={t('facts.trigger', 'Trigger')}>{triggerText(run, t)}</Fact>
      <Fact label={t('facts.finished', 'Finished')}>
        {run.finishedAt ? absoluteTime(run.finishedAt) : '—'}
      </Fact>
      <Fact label={t('facts.instance', 'Instance')}>
        <Shortened
          value={run.instance}
          shown={cut(run.instance, 24)}
          copyLabel={t('copy.instance', 'Copy host name')}
        />
      </Fact>
      <Fact label={t('facts.duration', 'Duration')}>{runDuration(run, t)}</Fact>
      {run.timedOutAt && (
        <Fact label={t('facts.timedOutAt', 'Timed out at')}>{absoluteTime(run.timedOutAt)}</Fact>
      )}
      <Fact label={t('facts.summary', 'Summary')} wide={Boolean(run.timedOutAt)}>
        {run.summary ?? '—'}
      </Fact>
    </Grid.Root>
  </Box>
);

/** UI-034: the run's error; the stack only when the job saved one (`captureStack`). */
const ErrorPanel = ({ error, t }: { error: NonNullable<RunDetail['error']>; t: T }) => (
  <Flex direction="column" gap={2} alignItems="stretch">
    <Notice variant="danger" title={error.name}>
      {error.message}
    </Notice>
    {error.stack && (
      <Accordion.Root>
        <Accordion.Item value="stack">
          <Accordion.Header>
            <Accordion.Trigger>{t('error.stack', 'Stack trace')}</Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Content>
            <Box tag="pre" padding={4} style={{ whiteSpace: 'pre-wrap', overflowX: 'auto' }}>
              <Mono>{error.stack}</Mono>
            </Box>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion.Root>
    )}
  </Flex>
);

/** UI-033 and UI-039: the job's data, read-only, or why it wasn't saved. */
const RunData = ({ run, t }: { run: RunDetail; t: T }) => {
  const { data, markers } = splitData(run.data);
  if (markers.dataTooLarge) {
    return (
      <Notice variant="default">
        {t(
          'banner.dataTooLarge',
          "This run's data wasn't saved: it was {size}, over the {limit} limit.",
          {
            size: bytes(markers.dataTooLarge.bytes),
            limit: bytes(markers.dataTooLarge.maxBytes),
          }
        )}
      </Notice>
    );
  }
  if (!data)
    return (
      <Typography textColor="neutral600">
        {t('empty.data', "This run didn't save any data.")}
      </Typography>
    );
  // Formatted JSON as selectable text: a read-only view doesn't need an editor (UI-033).
  return (
    <Box
      tag="pre"
      padding={4}
      background="neutral0"
      shadow="tableShadow"
      hasRadius
      aria-label={t('tab.data', 'Data')}
      style={{ whiteSpace: 'pre-wrap', overflowX: 'auto', maxHeight: '60rem', overflowY: 'auto' }}
    >
      <Mono>{JSON.stringify(data, null, 2)}</Mono>
    </Box>
  );
};

/**
 * While the run is in progress, reloads it and its new log lines every 5 s (UI-036), paused while
 * the page is hidden. When it finishes: one last log refresh, and a polite live region says "Run
 * finished" once (accessibility baseline); focus never moves.
 *
 * An abandoned run is still `running` in the store (abandoned is derived from its heartbeat), but
 * nothing is updating it, so the page stops polling (v0.8.1 review, F-036-1); it isn't announced as
 * finished. A run that didn't stop after its timeout keeps polling: it's still heartbeating and may
 * yet finish.
 */
const useLiveRun = (run: ReturnType<typeof useApi<RunDetail>>) => {
  const status = run.state.status === 'ok' ? run.state.data.status : null;
  const abandoned = run.state.status === 'ok' && run.state.data.abandoned;
  const live = status === 'running' && !abandoned;
  const [logTick, setLogTick] = useState(0);
  const [finished, setFinished] = useState(false);
  const { refresh } = run;
  const tick = useCallback(() => {
    refresh();
    setLogTick((n) => n + 1);
  }, [refresh]);
  usePolling(tick, live);

  const previous = useRef(status);
  useEffect(() => {
    if (previous.current === 'running' && status !== null && status !== 'running') {
      setFinished(true);
      setLogTick((n) => n + 1); // the lines written just before it finished
    }
    previous.current = status;
  }, [status]);
  return { live, logTick, finished };
};

/** UI-030 to UI-039: one run, its error, its log lines and its data. */
export const RunDetailPage = () => {
  const t = useT();
  const runId = useParams().runId ?? '';
  const run = useApi<RunDetail>(`/runs/${encodeURIComponent(runId)}`);
  // This instance, for the instance-scope banner on every page (Q3), and its log settings, named in
  // the log notices (the saved level, the line limit). They're this instance's current config, a
  // close stand-in for the run's; the page works without them.
  const settings = useApi<Pick<Settings, 'instance' | 'logs'>>('/settings');
  const logs = settings.state.status === 'ok' ? settings.state.data.logs : undefined;
  const { live, logTick, finished } = useLiveRun(run);
  const title = t('run.title', 'Run {runId}', { runId: shortRunId(runId) });
  // Always rendered, so screen readers know the region before its text changes.
  const announcement = (
    <VisuallyHidden>
      <span role="status" aria-live="polite">
        {finished ? t('refresh.finished', 'Run finished') : ''}
      </span>
    </VisuallyHidden>
  );

  if (run.state.status !== 'ok') {
    return (
      <Page.Main>
        <Page.Title>{title}</Page.Title>
        <Layouts.Header
          title={title}
          navigationAction={<BackLink to="..">{t('job.back', 'Back to jobs')}</BackLink>}
        />
        <Layouts.Content>
          <PageState
            state={run.state}
            notFound={t('notFound.run', "There's no run {runId}.", { runId })}
            onRetry={run.reload}
          />
        </Layouts.Content>
      </Page.Main>
    );
  }

  const detail = run.state.data;
  const { markers } = splitData(detail.data);
  return (
    <Page.Main>
      <Page.Title>{title}</Page.Title>
      <Layouts.Header
        title={title}
        navigationAction={
          <BackLink to={`../jobs/${encodeURIComponent(detail.jobName)}`}>{detail.jobName}</BackLink>
        }
        secondaryAction={<CopyButton value={detail.runId} label={t('copy.runId', 'Copy run ID')} />}
        primaryAction={
          <Flex gap={2} alignItems="center">
            <RunStatus run={detail} />
            {live && (
              <Typography variant="pi" textColor="neutral600">
                {t('refresh.updating', 'Updating every {seconds} s', {
                  seconds: POLL_INTERVAL_MS / 1000,
                })}
              </Typography>
            )}
          </Flex>
        }
      />
      {announcement}
      <Layouts.Content>
        <Flex direction="column" gap={4} alignItems="stretch">
          {settings.state.status === 'ok' && <Banners instance={settings.state.data.instance} />}
          <Facts run={detail} t={t} />
          {detail.error && <ErrorPanel error={detail.error} t={t} />}
          <Tabs.Root defaultValue="logs">
            <Tabs.List aria-label={t('tab.label', 'Run details')}>
              <Tabs.Trigger value="logs">
                {detail.logCount === null
                  ? t('tab.logsUnknown', 'Logs')
                  : t('tab.logs', 'Logs ({count, number})', { count: detail.logCount })}
              </Tabs.Trigger>
              <Tabs.Trigger value="data">{t('tab.data', 'Data')}</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="logs">
              <Box paddingTop={4}>
                <Flex direction="column" gap={4} alignItems="stretch">
                  {markers.droppedLogLines ? (
                    <Notice variant="warning">
                      {logs
                        ? t('banner.droppedLines', "{count} log lines weren't saved.", {
                            count: markers.droppedLogLines,
                            limit: logs.limits.maxEntriesPerRun,
                          })
                        : t('banner.droppedLinesNoLimit', "{count} log lines weren't saved.", {
                            count: markers.droppedLogLines,
                          })}
                    </Notice>
                  ) : null}
                  <LogViewer
                    runId={detail.runId}
                    refreshKey={logTick}
                    follow={live}
                    minLogLevel={logs?.minLogLevel}
                  />
                </Flex>
              </Box>
            </Tabs.Content>
            <Tabs.Content value="data">
              <Box paddingTop={4}>
                <RunData run={detail} t={t} />
              </Box>
            </Tabs.Content>
          </Tabs.Root>
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};
