import { Alert, Flex } from '@strapi/design-system';
import { useState } from 'react';
import { useIntl } from 'react-intl';

import type { Instance } from '../api/types';
import { getTranslation } from '../utils/getTranslation';

type Kind = 'instanceScope' | 'cronOff' | 'noLock';

/**
 * The configuration banners (UI-011, UI-012, UI-013). The instance-scope one is on every page
 * (v0.4.1 Q3); `withCron` adds the cron and lock ones (jobs list). Closing one hides it until the
 * page is opened again: it describes how the app is configured.
 */
export const Banners = ({
  instance,
  withCron = false,
}: {
  instance: Instance;
  withCron?: boolean;
}) => {
  const { formatMessage } = useIntl();
  const [closed, setClosed] = useState<Kind[]>([]);
  const t = (id: string, defaultMessage: string) =>
    formatMessage({ id: getTranslation(id), defaultMessage });
  const shown: Array<{ kind: Kind; variant: 'default' | 'warning'; text: string }> = [];
  if (instance.runStore.scope === 'instance' || instance.logStore.scope === 'instance') {
    shown.push({
      kind: 'instanceScope',
      variant: 'default',
      text: t('banner.instanceScope', 'History shown is for this instance only.'),
    });
  }
  if (withCron && !instance.cronEnabled) {
    shown.push({
      kind: 'cronOff',
      variant: 'warning',
      text: t('banner.cronOff', 'Cron is disabled on this instance.'),
    });
  }
  if (withCron && instance.unprotectedSingletons) {
    shown.push({
      kind: 'noLock',
      variant: 'warning',
      text: t('banner.noLock', "Singleton jobs aren't protected on this instance."),
    });
  }
  const visible = shown.filter((banner) => !closed.includes(banner.kind));
  if (visible.length === 0) return null;
  return (
    <Flex direction="column" gap={2} alignItems="stretch">
      {visible.map((banner) => (
        <Alert
          key={banner.kind}
          variant={banner.variant}
          closeLabel={t('banner.close', 'Close')}
          onClose={() => setClosed((list) => [...list, banner.kind])}
        >
          {banner.text}
        </Alert>
      ))}
    </Flex>
  );
};
