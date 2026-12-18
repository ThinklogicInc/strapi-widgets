import {
  Badge,
  EmptyStateLayout,
  Flex,
  Link,
  LinkButton,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tooltip,
  Tr,
  Typography,
} from '@strapi/design-system';
import { Cog, Lock } from '@strapi/icons';
import { Layouts, Page } from '@strapi/strapi/admin';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';
import { NavLink, useNavigate } from 'react-router-dom';

import type { JobsResponse, RunSummary } from '../api/types';
import { useApi } from '../api/useApi';
import { Banners } from '../components/Banners';
import { Mono } from '../components/Mono';
import { PageState } from '../components/PageState';
import { RunStatus } from '../components/RunStatus';
import { docsLink } from '../docs';
import { PLUGIN_ID } from '../pluginId';
import { absoluteTime, cut, duration, relativeTime, scheduleInWords } from '../utils/format';
import { getTranslation } from '../utils/getTranslation';

/** "1m 23s", or "running for 1m 23s" while the run is still going (Q2). */
export const runDuration = (
  run: RunSummary,
  t: (id: string, d: string, v?: Record<string, string>) => string
) =>
  run.durationMs !== null
    ? duration(run.durationMs)
    : run.status === 'running'
      ? t('duration.running', 'running for {duration}', {
          duration: duration(Date.now() - new Date(run.startedAt).getTime()),
        })
      : '—';

/** UI-010: every job, its schedule and its latest run (v0.4.1 wireframe "Jobs list"). */
export const JobsListPage = () => {
  const { formatMessage, locale } = useIntl();
  const navigate = useNavigate();
  const t = (
    id: string,
    defaultMessage: string,
    values?: Record<string, string | number | boolean>
  ) => formatMessage({ id: getTranslation(id), defaultMessage }, values);
  const { state, reload } = useApi<JobsResponse>('/jobs');
  const title = t('jobs.title', 'Job Runs');

  if (state.status !== 'ok') {
    return (
      <Page.Main>
        <Page.Title>{title}</Page.Title>
        <Layouts.Header title={title} />
        <Layouts.Content>
          <PageState state={state} notFound={title} onRetry={reload} />
        </Layouts.Content>
      </Page.Main>
    );
  }

  const { jobs, instance } = state.data;
  // The plugin's own jobs (job-runs:maintenance) are always registered, so they neither count in
  // "N jobs" nor hide the empty state (v0.8.1 review: N-1, F-016-2, F-051-3).
  const appJobs = jobs.filter((job) => !job.internal);
  return (
    <Page.Main>
      <Page.Title>{title}</Page.Title>
      <Layouts.Header
        title={title}
        primaryAction={
          // UI-015: the settings page also lives in Strapi's Settings menu.
          <LinkButton
            tag={NavLink}
            to={`/settings/${PLUGIN_ID}`}
            variant="tertiary"
            startIcon={<Cog />}
          >
            {t('action.settings', 'Settings')}
          </LinkButton>
        }
        subtitle={t('jobs.subtitle', '{count} jobs', {
          count: appJobs.length,
          instance: cut(instance.host, 24),
          cron: instance.cronEnabled,
        })}
      />
      <Layouts.Content>
        <Flex direction="column" gap={4} alignItems="stretch">
          <Banners instance={instance} withCron />
          {appJobs.length === 0 && (
            <EmptyStateLayout
              content={t('empty.jobs', 'No jobs yet.')}
              // `content` only takes a string, so the hint with its code goes in the action slot.
              action={
                <Flex direction="column" gap={2}>
                  <Typography textColor="neutral600" textAlign="center">
                    {formatMessage(
                      {
                        id: getTranslation('empty.jobs.hint'),
                        defaultMessage:
                          'Register one with <code>strapi.plugin("job-runs").service("registry").register(…)</code> in your app\'s <code>register()</code> or <code>bootstrap()</code>.',
                      },
                      { code: (chunks: ReactNode[]) => <Mono>{chunks}</Mono> }
                    )}
                  </Typography>
                  <Link href={docsLink('quick-start')} isExternal>
                    {t('empty.jobs.link', 'How to register jobs')}
                  </Link>
                </Flex>
              }
            />
          )}
          {jobs.length > 0 && (
            <Table colCount={5} rowCount={jobs.length + 1}>
              <Thead>
                <Tr>
                  {['job', 'schedule', 'lastRun', 'lastStatus', 'duration'].map((column) => (
                    <Th key={column}>
                      <Typography variant="sigma">{t(`column.${column}`, column)}</Typography>
                    </Th>
                  ))}
                </Tr>
              </Thead>
              <Tbody>
                {jobs.map((job) => {
                  const words = job.schedule ? scheduleInWords(job.schedule) : null;
                  const run = job.lastRun;
                  const to = `jobs/${encodeURIComponent(job.name)}`;
                  return (
                    <Tr key={job.name} onClick={() => navigate(to)} style={{ cursor: 'pointer' }}>
                      <Td>
                        <Flex direction="column" alignItems="flex-start" gap={1}>
                          <Flex gap={2}>
                            {/* The real link, for keyboards and screen readers; the row click is a shortcut. */}
                            <Link
                              tag={NavLink}
                              to={to}
                              onClick={(event: { stopPropagation(): void }) =>
                                event.stopPropagation()
                              }
                            >
                              {job.name}
                            </Link>
                            {job.singleton && (
                              <Tooltip
                                label={t(
                                  'badge.singleton.tooltip',
                                  'Runs on at most one instance at a time.'
                                )}
                              >
                                <Badge>
                                  <Flex gap={1}>
                                    {/* The text's line height (1rem): the default 1.6rem icon made this badge taller than the others (v0.8.1). */}
                                    <Lock aria-hidden width="1rem" height="1rem" />
                                    {t('badge.singleton', 'Singleton')}
                                  </Flex>
                                </Badge>
                              </Tooltip>
                            )}
                            {job.internal && (
                              <Tooltip
                                label={t(
                                  'badge.internal.tooltip',
                                  'Registered by the Job Runs plugin.'
                                )}
                              >
                                <Badge>{t('badge.internal', 'Plugin job')}</Badge>
                              </Tooltip>
                            )}
                          </Flex>
                          {job.description && (
                            <Tooltip label={job.description}>
                              <Typography textColor="neutral600" ellipsis>
                                {job.description}
                              </Typography>
                            </Tooltip>
                          )}
                        </Flex>
                      </Td>
                      <Td>
                        {job.schedule ? (
                          <Tooltip label={job.schedule}>
                            <Typography>{words ?? job.schedule}</Typography>
                          </Tooltip>
                        ) : (
                          <Typography textColor="neutral600">
                            {t('schedule.manualOnly', '— (manual only)')}
                          </Typography>
                        )}
                      </Td>
                      <Td>
                        {run ? (
                          <Tooltip label={absoluteTime(run.startedAt)}>
                            <Typography>{relativeTime(run.startedAt, locale)}</Typography>
                          </Tooltip>
                        ) : (
                          <Typography textColor="neutral600">
                            {t('lastRun.never', 'Never')}
                          </Typography>
                        )}
                      </Td>
                      <Td>{run ? <RunStatus run={run} /> : <Typography>—</Typography>}</Td>
                      <Td>
                        <Typography>{run ? runDuration(run, t) : '—'}</Typography>
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          )}
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};
