import { Flex, Status, Tooltip, Typography } from '@strapi/design-system';
import {
  ArrowClockwise,
  CheckCircle,
  Clock,
  CrossCircle,
  Loader,
  Lock,
  Minus,
  WarningCircle,
} from '@strapi/icons';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';

import type { RunSummary, RunStatus as Status_ } from '../api/types';
import { relativeTime } from '../utils/format';
import { getTranslation } from '../utils/getTranslation';

type Variant = 'primary' | 'success' | 'danger' | 'neutral' | 'warning' | 'secondary';

/** UI-031 (v0.4.1 Q4): a `Status` with an icon and a word, never colour alone. */
const STATUS: Record<Status_, { variant: Variant; icon: ReactNode; label: string }> = {
  running: { variant: 'primary', icon: <Loader aria-hidden />, label: 'Running' },
  succeeded: { variant: 'success', icon: <CheckCircle aria-hidden />, label: 'Succeeded' },
  failed: { variant: 'danger', icon: <CrossCircle aria-hidden />, label: 'Failed' },
  skipped: { variant: 'neutral', icon: <Minus aria-hidden />, label: 'Skipped' },
  interrupted: { variant: 'warning', icon: <WarningCircle aria-hidden />, label: 'Interrupted' },
  // Reserved (1.2.0): no run has it yet. A word and an icon of its own, like every status.
  'will-retry': { variant: 'warning', icon: <ArrowClockwise aria-hidden />, label: 'Will retry' },
};

const Pill = ({
  variant,
  icon,
  text,
  tooltip,
}: {
  variant: Variant;
  icon: ReactNode;
  text: string;
  tooltip?: string;
}) => {
  const pill = (
    <Status variant={variant} size="S">
      <Flex gap={1} alignItems="center">
        {icon}
        <Typography variant="omega" fontWeight="bold">
          {text}
        </Typography>
      </Flex>
    </Status>
  );
  return tooltip ? <Tooltip label={tooltip}>{pill}</Tooltip> : pill;
};

/** The run's status, then the derived badges (UI-032) and the failure reason, when they apply. */
export const RunStatus = ({ run }: { run: RunSummary }) => {
  const { formatMessage, locale } = useIntl();
  const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
    formatMessage({ id: getTranslation(id), defaultMessage }, values);
  // Worked out when the badge renders; lists and run pages refresh, so it stays close enough.
  const now = Date.now();
  const minutesSinceHeartbeat = Math.max(
    1,
    Math.round((now - new Date(run.heartbeatAt).getTime()) / 60_000)
  );
  const status = STATUS[run.status];
  const reason = run.status === 'failed' ? run.error?.name : undefined;
  return (
    <Flex gap={1} wrap="wrap">
      <Pill
        variant={status.variant}
        icon={status.icon}
        text={t(`status.${run.status}`, status.label)}
      />
      {run.abandoned && (
        <Pill
          variant="warning"
          icon={<Clock aria-hidden />}
          text={t('badge.abandoned', 'Abandoned')}
          tooltip={t('badge.abandoned.tooltip', 'No heartbeat for {minutes, number} min', {
            minutes: minutesSinceHeartbeat,
          })}
        />
      )}
      {run.overdueAfterTimeout && (
        <Pill
          variant="warning"
          icon={<Clock aria-hidden />}
          text={t('badge.timeoutOverdue', "Didn't stop after timeout")}
          tooltip={t('badge.timeoutOverdue.tooltip', 'It timed out {time} and is still running', {
            time: run.timedOutAt ? relativeTime(run.timedOutAt, locale, now) : '',
          })}
        />
      )}
      {reason === 'TimeoutError' && (
        <Pill
          variant="secondary"
          icon={<Clock aria-hidden />}
          text={t('badge.timedOut', 'Timed out')}
        />
      )}
      {reason === 'LockLostError' && (
        <Pill
          variant="secondary"
          icon={<Lock aria-hidden />}
          text={t('badge.lockLost', 'Lock lost')}
        />
      )}
    </Flex>
  );
};
