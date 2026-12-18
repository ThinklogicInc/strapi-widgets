import { Button, EmptyStateLayout, Flex } from '@strapi/design-system';
import { WarningCircle } from '@strapi/icons';
import { Page } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';

import type { ApiState } from '../api/useApi';
import { getTranslation } from '../utils/getTranslation';

/**
 * What a page shows instead of its content (v0.4.1 states.md, UI-051): a loader, Strapi's own
 * no-permission page, a not-found message, or an error with a retry button. Never server details.
 */
export const PageState = ({
  state,
  notFound,
  onRetry,
}: {
  state: ApiState<unknown>;
  notFound: string;
  onRetry: () => void;
}) => {
  const { formatMessage } = useIntl();
  const t = (id: string, defaultMessage: string) =>
    formatMessage({ id: getTranslation(id), defaultMessage });
  if (state.status === 'loading') return <Page.Loading>{t('loading', 'Loading…')}</Page.Loading>;
  if (state.status === 'forbidden') return <Page.NoPermissions />;
  const content =
    state.status === 'not-found'
      ? notFound
      : state.status === 'unavailable'
        ? t('error.unavailable', "The run store isn't answering.")
        : t('error.load', "Couldn't load this page.");
  return (
    <Flex direction="column" alignItems="stretch">
      <EmptyStateLayout
        icon={<WarningCircle width="6.4rem" height="6.4rem" />}
        content={content}
        action={
          state.status === 'not-found' ? undefined : (
            <Button variant="secondary" onClick={onRetry}>
              {t('error.retry', 'Retry')}
            </Button>
          )
        }
      />
    </Flex>
  );
};
