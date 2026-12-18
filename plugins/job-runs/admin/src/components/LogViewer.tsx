import {
  Badge,
  Box,
  Button,
  Checkbox,
  EmptyStateLayout,
  Flex,
  Link,
  SingleSelect,
  SingleSelectOption,
  Table,
  Tbody,
  Td,
  TextButton,
  Th,
  Thead,
  Tooltip,
  Tr,
  Typography,
} from '@strapi/design-system';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

import type { LogLevel, LogLine, LogSource } from '../api/types';
import { query, useApi } from '../api/useApi';
import { docsLink } from '../docs';
import { bytes, logTime } from '../utils/format';
import { getTranslation } from '../utils/getTranslation';
import { type T, useT } from '../utils/useT';
import { Mono } from './Mono';
import { PageState } from './PageState';

/** Lines per "Load more" (v0.4.1 wireframe). */
export const LINES_PER_PAGE = 100;
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
const SOURCES: LogSource[] = ['job', 'strapi', 'host-logger'];
const SOURCE_KEY: Record<LogSource, string> = {
  job: 'job',
  strapi: 'strapi',
  'host-logger': 'hostLogger',
};
/**
 * Each level's text colour, AA (4.5:1) against the table's `neutral0` in both admin themes (v0.8.1
 * review; Design System 2.2.4 tokens). No warning token passes in the light theme (`warning600`
 * 2.9:1, `warning700` 4.4:1), so WARN is neutral like INFO: the level is a word, so colour was never
 * the only signal. `danger600` passes (light 5.2:1, dark 4.8:1).
 */
const LEVEL_COLOUR: Record<LogLevel, string> = {
  debug: 'neutral600',
  info: 'neutral800',
  warn: 'neutral800',
  error: 'danger600',
};

type TooLarge = { _jobRuns: { contextTooLarge: { bytes: number; maxBytes: number } } };
const tooLarge = (context: LogLine['context']) =>
  (context as Partial<TooLarge> | null)?._jobRuns?.contextTooLarge ?? null;

/** UI-060: the line's source as a short word, with what it means in a tooltip. */
const SourceBadge = ({ source, t }: { source: LogSource; t: T }) => (
  <Tooltip label={t(`log.source.${SOURCE_KEY[source]}.tooltip`, source)}>
    <Badge>{t(`log.source.${SOURCE_KEY[source]}`, source)}</Badge>
  </Tooltip>
);

const Context = ({ line, t }: { line: LogLine; t: T }) => {
  const marker = tooLarge(line.context);
  if (marker) {
    return (
      <Typography textColor="neutral600">
        {t('log.contextTooLarge', 'context too large ({size}, over {limit})', {
          size: bytes(marker.bytes),
          limit: bytes(marker.maxBytes),
        })}
      </Typography>
    );
  }
  return (
    <Box tag="pre" padding={2} background="neutral100" hasRadius style={{ whiteSpace: 'pre-wrap' }}>
      <Mono>{JSON.stringify(line.context, null, 2)}</Mono>
    </Box>
  );
};

/**
 * UI-035: a run's log lines in `seq` order, with level checkboxes and a source filter (Q5: no
 * text search). "Load more" pages forward with the store's cursor; changing a filter starts over.
 *
 * Auto-refresh (UI-036, v0.8.0): each change of `refreshKey` asks for the last page again, quietly,
 * and replaces it, so new lines appear without duplicates; the lines of earlier pages stay as they
 * are. With `follow` (the run is in progress), a last page that has filled up moves on to the next.
 */
export const LogViewer = ({
  runId,
  refreshKey = 0,
  follow = false,
  minLogLevel,
}: {
  runId: string;
  refreshKey?: number;
  follow?: boolean;
  /** This instance's saved log level (`GET /settings`), named when no lines were saved. */
  minLogLevel?: LogLevel;
}) => {
  const t = useT();
  const { formatMessage } = useIntl();
  const [levels, setLevels] = useState<LogLevel[]>(LEVELS);
  const [source, setSource] = useState<LogSource | ''>('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  /** The lines of the pages before the one `cursor` asks for. */
  const [earlier, setEarlier] = useState<LogLine[]>([]);
  const [open, setOpen] = useState<number[]>([]);

  const { state, reload, refresh } = useApi<LogLine[]>(
    `/runs/${encodeURIComponent(runId)}/logs${query({
      level: levels.length === LEVELS.length ? undefined : levels,
      source,
      cursor,
      limit: String(LINES_PER_PAGE),
    })}`
  );

  const lines = state.status === 'ok' ? [...earlier, ...state.data] : earlier;
  const next = state.status === 'ok' ? state.nextCursor : null;

  /** Keeps the current page's lines and asks for the next page. */
  const advance = () => {
    if (state.status !== 'ok' || !state.nextCursor) return;
    const page = state.data;
    setEarlier((shown) => [...shown, ...page]);
    setCursor(state.nextCursor);
  };

  const seen = useRef(refreshKey);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only when `refreshKey` changes
  useEffect(() => {
    if (seen.current === refreshKey) return;
    seen.current = refreshKey;
    if (state.status === 'ok' && state.nextCursor) {
      if (follow) advance(); // otherwise "Load more" is already offered
      return;
    }
    refresh();
  }, [refreshKey]);

  const restart = () => {
    setCursor(undefined);
    setEarlier([]);
    setOpen([]);
  };
  const toggleLevel = (level: LogLevel, on: boolean) => {
    setLevels((list) =>
      on ? LEVELS.filter((l) => l === level || list.includes(l)) : list.filter((l) => l !== level)
    );
    restart();
  };

  const firstPageLoading = state.status === 'loading' && earlier.length === 0;
  const failed = state.status !== 'ok' && state.status !== 'loading';

  return (
    <Flex direction="column" gap={3} alignItems="stretch">
      <Flex justifyContent="space-between" alignItems="center" wrap="wrap" gap={3}>
        <Flex gap={3} role="group" aria-label={t('filter.levels', 'Levels')}>
          <Typography variant="pi" fontWeight="bold">
            {t('filter.levels', 'Levels')}
          </Typography>
          {LEVELS.map((level) => (
            <Checkbox
              key={level}
              checked={levels.includes(level)}
              // At least one level stays on: no levels would show nothing.
              disabled={levels.length === 1 && levels.includes(level)}
              onCheckedChange={(checked: boolean | 'indeterminate') =>
                toggleLevel(level, checked === true)
              }
            >
              {t(`log.level.${level}`, level)}
            </Checkbox>
          ))}
        </Flex>
        <Box minWidth="20rem">
          <SingleSelect
            aria-label={t('filter.source', 'Source')}
            value={source}
            onChange={(value: string | number) => {
              setSource(value as LogSource | '');
              restart();
            }}
          >
            <SingleSelectOption value="">
              {t('filter.allSources', 'All sources')}
            </SingleSelectOption>
            {SOURCES.map((value) => (
              <SingleSelectOption key={value} value={value}>
                {t(`log.source.${SOURCE_KEY[value]}`, value)}
              </SingleSelectOption>
            ))}
          </SingleSelect>
        </Box>
      </Flex>

      {firstPageLoading || (failed && lines.length === 0) ? (
        <PageState state={state} notFound="" onRetry={reload} />
      ) : lines.length === 0 ? (
        <EmptyStateLayout
          content={
            minLogLevel
              ? t('empty.logs', 'No log lines were saved for this run.', {
                  level: t(`log.level.${minLogLevel}`, minLogLevel),
                })
              : t('empty.logsNoLevel', 'No log lines were saved for this run.')
          }
          // A-12: say what's captured, since an app logging through its own logger gets empty runs.
          action={
            <Flex direction="column" gap={2}>
              <Typography textColor="neutral600" textAlign="center">
                {formatMessage(
                  {
                    id: getTranslation('empty.logs.hint'),
                    defaultMessage:
                      'Only <code>ctx.log</code>, <code>strapi.log</code> and a logger you connected to the plugin are captured.',
                  },
                  { code: (chunks: ReactNode[]) => <Mono>{chunks}</Mono> }
                )}
              </Typography>
              <Link href={docsLink('run-logs')} isExternal>
                {t('empty.logs.link', "What's captured")}
              </Link>
            </Flex>
          }
        />
      ) : (
        <Table colCount={5} rowCount={lines.length + 1}>
          <Thead>
            <Tr>
              {['time', 'level', 'source', 'message'].map((column) => (
                <Th key={column}>
                  <Typography variant="sigma">{t(`column.${column}`, column)}</Typography>
                </Th>
              ))}
              <Th>
                <Typography variant="sigma">{t('column.context', 'Context')}</Typography>
              </Th>
            </Tr>
          </Thead>
          <Tbody>
            {lines.map((line) => {
              const expanded = open.includes(line.seq);
              return (
                <Fragment key={line.seq}>
                  <Tr>
                    <Td>
                      <Mono>{logTime(line.timestamp)}</Mono>
                    </Td>
                    <Td>
                      <Typography
                        variant="pi"
                        fontWeight="bold"
                        textColor={LEVEL_COLOUR[line.level]}
                      >
                        {t(`log.level.${line.level}`, line.level).toUpperCase()}
                      </Typography>
                    </Td>
                    <Td>
                      <SourceBadge source={line.source} t={t} />
                    </Td>
                    <Td style={{ whiteSpace: 'normal' }}>
                      <Typography>{line.message}</Typography>
                    </Td>
                    <Td>
                      {line.context && (
                        <TextButton
                          aria-expanded={expanded}
                          onClick={() =>
                            setOpen((list) =>
                              expanded
                                ? list.filter((seq) => seq !== line.seq)
                                : [...list, line.seq]
                            )
                          }
                        >
                          {expanded
                            ? t('log.hideContext', 'Hide context')
                            : t('log.showContext', 'Show context')}
                        </TextButton>
                      )}
                    </Td>
                  </Tr>
                  {expanded && line.context && (
                    <Tr>
                      <Td colSpan={5}>
                        <Context line={line} t={t} />
                      </Td>
                    </Tr>
                  )}
                </Fragment>
              );
            })}
          </Tbody>
        </Table>
      )}

      {failed && lines.length > 0 && <PageState state={state} notFound="" onRetry={reload} />}
      {(next || (state.status === 'loading' && earlier.length > 0)) && (
        <Flex justifyContent="center">
          <Button variant="secondary" loading={state.status === 'loading'} onClick={advance}>
            {t('paging.loadMore', 'Load more')}
          </Button>
        </Flex>
      )}
    </Flex>
  );
};
