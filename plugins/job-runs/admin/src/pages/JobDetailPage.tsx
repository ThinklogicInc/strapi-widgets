import {
  Badge,
  Box,
  Button,
  EmptyStateLayout,
  Flex,
  Link,
  Loader,
  SingleSelect,
  SingleSelectOption,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tooltip,
  Tr,
  Typography,
} from '@strapi/design-system';
import { ArrowLeft, ChevronLeft, ChevronRight, Lock } from '@strapi/icons';
import { Layouts, Page } from '@strapi/strapi/admin';
import { type ReactNode, useState } from 'react';
import { useIntl } from 'react-intl';
import { NavLink, useNavigate, useParams } from 'react-router-dom';

import type { Instance, Job, RunSummary, RunStatus as Status } from '../api/types';
import { query, useApi, useKept } from '../api/useApi';
import { usePolling } from '../api/usePolling';
import { RunNowButton } from '../components/actions';
import { Banners } from '../components/Banners';
import { PageState } from '../components/PageState';
import { RunStatus } from '../components/RunStatus';
import { Shortened } from '../components/Shortened';
import { absoluteTime, cut, duration, relativeTime, scheduleInWords } from '../utils/format';
import { type T, useT } from '../utils/useT';
import { runDuration } from './JobsListPage';

/** Runs per page on the job detail page (v0.4.1 wireframe). */
export const RUNS_PER_PAGE = 20;
const STATUSES: Status[] = ['running', 'succeeded', 'failed', 'skipped', 'interrupted'];

/** "Manual, by Alex R.", "Schedule", … (Q8: the admin user's name, not their ID). */
export const triggerText = (run: RunSummary, t: T) =>
  run.trigger === 'manual' && run.triggeredByName
    ? t('trigger.manualBy', 'Manual, by {user}', { user: run.triggeredByName })
    : t(`trigger.${run.trigger}`, run.trigger);

/** The job's settings on one line; settings the job doesn't set are left out. */
const settingsLine = (job: Job, t: T) => {
  const parts: string[] = [];
  if (job.schedule) {
    const words = scheduleInWords(job.schedule);
    parts.push(
      t('job.schedule', 'Schedule: {schedule}', {
        schedule: words ? `${words} (${job.schedule})` : job.schedule,
      })
    );
  } else {
    // "Schedule: manual only" here; the jobs list's column keeps "— (manual only)" (F-020-5).
    parts.push(t('job.scheduleManualOnly', 'Schedule: manual only'));
  }
  if (job.timeoutMs !== null) {
    parts.push(t('job.timeout', 'Timeout: {timeout}', { timeout: duration(job.timeoutMs) }));
  }
  parts.push(t('job.overlap', 'Overlap: {overlap}', { overlap: job.overlap }));
  const keeps: string[] = [];
  if (job.retention?.days !== undefined) {
    keeps.push(t('job.retentionDays', '{days} days', { days: job.retention.days }));
  }
  if (job.retention?.maxRuns !== undefined) {
    keeps.push(t('job.retentionRuns', '{runs} runs', { runs: job.retention.maxRuns }));
  }
  if (keeps.length > 0) parts.push(t('job.retention', 'Keeps {what}', { what: keeps.join(', ') }));
  return parts.join(' · ');
};

export const BackLink = ({ to, children }: { to: string; children: string }) => (
  <Link tag={NavLink} to={to} startIcon={<ArrowLeft />}>
    {children}
  </Link>
);

/**
 * UI-020: one job, its settings and its runs, newest first, with cursor paging. "Run now"
 * (UI-021) with `trigger`; the newest page refreshes every 5 s while it's shown and the page is
 * visible, for every job, so runs started anywhere appear on their own (UI-022).
 */
export const JobDetailPage = () => {
  const t = useT();
  const { locale } = useIntl();
  const navigate = useNavigate();
  const name = useParams().name ?? '';
  const [status, setStatus] = useState<Status | ''>('');
  // The cursors of the pages before this one: "Older" pushes, "Newer" pops (no page numbers).
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);

  const job = useApi<Job & { instance: Instance }>(`/jobs/${encodeURIComponent(name)}`);
  const runs = useApi<RunSummary[]>(
    job.state.status === 'ok'
      ? `/jobs/${encodeURIComponent(name)}/runs${query({ status, cursor, limit: String(RUNS_PER_PAGE) })}`
      : null
  );
  // Paging and filtering keep the current rows until the next ones arrive (F-020-2).
  const shown = useKept(runs.state, name);
  // Only on the newest page: paging back to older runs isn't disturbed.
  usePolling(runs.refresh, job.state.status === 'ok' && cursors.length === 0);
  const back = <BackLink to="..">{t('job.back', 'Back to jobs')}</BackLink>;

  if (job.state.status !== 'ok') {
    return (
      <Page.Main>
        <Page.Title>{name}</Page.Title>
        <Layouts.Header title={name} navigationAction={back} />
        <Layouts.Content>
          <PageState
            state={job.state}
            notFound={t('notFound.job', "There's no job named {name} on this instance.", { name })}
            onRetry={job.reload}
          />
        </Layouts.Content>
      </Page.Main>
    );
  }

  const definition = job.state.data;
  // A new run is the newest: show the newest page, now rather than at the next tick.
  const started = () => {
    if (cursors.length > 0) setCursors([]);
    else runs.refresh();
  };
  const runNow = (variant?: 'secondary') => (
    <RunNowButton job={definition.name} onStarted={started} variant={variant} />
  );
  const filter = (value: string | number) => {
    setStatus(value as Status | '');
    setCursors([]);
  };

  return (
    <Page.Main>
      <Page.Title>{definition.name}</Page.Title>
      <Layouts.Header
        title={definition.name}
        navigationAction={back}
        primaryAction={runNow()}
        secondaryAction={
          definition.singleton ? (
            <Tooltip
              label={t('badge.singleton.tooltip', 'Runs on at most one instance at a time.')}
            >
              <Badge>
                <Flex gap={1}>
                  {/* The text's line height (1rem): the default 1.6rem icon made this badge taller than the others (v0.8.1). */}
                  <Lock aria-hidden width="1rem" height="1rem" />
                  {t('badge.singleton', 'Singleton')}
                </Flex>
              </Badge>
            </Tooltip>
          ) : undefined
        }
        subtitle={
          <Flex direction="column" alignItems="flex-start" gap={1}>
            {definition.description && <Typography>{definition.description}</Typography>}
            <Typography textColor="neutral600">{settingsLine(definition, t)}</Typography>
          </Flex>
        }
      />
      <Layouts.Content>
        <Flex direction="column" gap={4} alignItems="stretch">
          <Banners instance={definition.instance} />
          <Flex justifyContent="space-between" alignItems="flex-end">
            <Typography variant="delta" tag="h2">
              {t('runs.title', 'Runs')}
            </Typography>
            <Box minWidth="20rem">
              <SingleSelect
                aria-label={t('filter.status', 'Status')}
                value={status}
                onChange={filter}
              >
                <SingleSelectOption value="">
                  {t('filter.allStatuses', 'All statuses')}
                </SingleSelectOption>
                {STATUSES.map((value) => (
                  <SingleSelectOption key={value} value={value}>
                    {t(`status.${value}`, value)}
                  </SingleSelectOption>
                ))}
              </SingleSelect>
            </Box>
          </Flex>
          <RunsTable
            state={shown.state}
            onRetry={runs.reload}
            status={status}
            onShowAll={() => filter('')}
            emptyAction={runNow('secondary')}
            onOpen={(runId) => navigate(`../runs/${encodeURIComponent(runId)}`)}
            locale={locale}
            t={t}
          />
          <Flex justifyContent="flex-end" gap={2}>
            {shown.loading && <Loader small>{t('loading', 'Loading…')}</Loader>}
            <Button
              variant="tertiary"
              startIcon={<ChevronLeft />}
              disabled={cursors.length === 0}
              onClick={() => setCursors((list) => list.slice(0, -1))}
            >
              {t('paging.newer', 'Newer')}
            </Button>
            <Button
              variant="tertiary"
              endIcon={<ChevronRight />}
              // Not while the next page loads: the cursor shown belongs to the rows kept on screen.
              disabled={runs.state.status !== 'ok' || runs.state.nextCursor === null}
              onClick={() => {
                if (runs.state.status === 'ok' && runs.state.nextCursor) {
                  const next = runs.state.nextCursor;
                  setCursors((list) => [...list, next]);
                }
              }}
            >
              {t('paging.older', 'Older')}
            </Button>
          </Flex>
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};

const RunsTable = ({
  state,
  onRetry,
  status,
  onShowAll,
  emptyAction,
  onOpen,
  locale,
  t,
}: {
  state: ReturnType<typeof useApi<RunSummary[]>>['state'];
  onRetry: () => void;
  status: Status | '';
  onShowAll: () => void;
  /** "Run now" in the "No runs yet" state (states.md), or nothing without `trigger`. */
  emptyAction: ReactNode;
  onOpen: (runId: string) => void;
  locale: string;
  t: T;
}) => {
  if (state.status !== 'ok') return <PageState state={state} notFound="" onRetry={onRetry} />;
  if (state.data.length === 0) {
    return status ? (
      <EmptyStateLayout
        content={t('empty.runsFiltered', 'No {status} runs.', {
          status: t(`status.${status}`, status).toLowerCase(),
        })}
        action={
          <Button variant="secondary" onClick={onShowAll}>
            {t('empty.runsShowAll', 'Show all statuses')}
          </Button>
        }
      />
    ) : (
      <EmptyStateLayout content={t('empty.runs', 'No runs yet.')} action={emptyAction} />
    );
  }
  const columns = ['started', 'status', 'duration', 'trigger', 'instance', 'summary'];
  return (
    <Table colCount={columns.length} rowCount={state.data.length + 1}>
      <Thead>
        <Tr>
          {columns.map((column) => (
            <Th key={column}>
              <Typography variant="sigma">{t(`column.${column}`, column)}</Typography>
            </Th>
          ))}
        </Tr>
      </Thead>
      <Tbody>
        {state.data.map((run) => (
          <Tr key={run.runId} onClick={() => onOpen(run.runId)} style={{ cursor: 'pointer' }}>
            <Td>
              <Tooltip label={absoluteTime(run.startedAt)}>
                {/* The real link, for keyboards and screen readers; the row click is a shortcut. */}
                <Link
                  tag={NavLink}
                  to={`../runs/${encodeURIComponent(run.runId)}`}
                  onClick={(event: { stopPropagation(): void }) => event.stopPropagation()}
                >
                  {relativeTime(run.startedAt, locale)}
                </Link>
              </Tooltip>
            </Td>
            <Td>
              <RunStatus run={run} />
            </Td>
            <Td>
              <Typography>{runDuration(run, t)}</Typography>
            </Td>
            <Td>
              <Typography>{triggerText(run, t)}</Typography>
            </Td>
            <Td>
              <Shortened value={run.instance} shown={cut(run.instance, 24)} />
            </Td>
            <Td>
              {run.summary ? (
                <Tooltip label={run.summary}>
                  <Typography ellipsis>{cut(run.summary, 60)}</Typography>
                </Tooltip>
              ) : (
                <Typography textColor="neutral600">—</Typography>
              )}
            </Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
};
