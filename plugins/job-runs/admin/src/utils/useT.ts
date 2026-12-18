import { useCallback } from 'react';
import { useIntl } from 'react-intl';

import { getTranslation } from './getTranslation';

export type Values = Record<string, string | number | boolean | null | undefined>;
export type T = (id: string, defaultMessage: string, values?: Values) => string;

/** The plugin's translation function: `t('jobs.title', 'Job Runs')` reads `job-runs.jobs.title`. */
export const useT = (): T => {
  const { formatMessage } = useIntl();
  return useCallback(
    (id, defaultMessage, values) =>
      formatMessage({ id: getTranslation(id), defaultMessage }, values as never),
    [formatMessage]
  );
};
