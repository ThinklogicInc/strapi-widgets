import { SingleSelect, SingleSelectOption } from '@strapi/design-system';
import { useFetchClient, useStrapiApp } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import { getTranslation } from '../utils/getTranslation';

interface Locale {
  code: string;
  name: string;
  isDefault: boolean;
}

interface LocaleSelectProps {
  value?: string;
  onChange: (locale: string) => void;
}

/**
 * Locale switch, shown only when the i18n plugin is installed. It changes which localized
 * fields are displayed; folder placement is per document and does not depend on the locale.
 */
const LocaleSelect = ({ value, onChange }: LocaleSelectProps) => {
  const { formatMessage } = useIntl();
  const hasI18n = useStrapiApp('LocaleSelect', (state) => Boolean(state.plugins?.i18n));
  const { get } = useFetchClient();
  const [locales, setLocales] = React.useState<Locale[]>([]);

  React.useEffect(() => {
    if (!hasI18n) {
      return;
    }
    let cancelled = false;
    get<Locale[]>('/i18n/locales')
      .then(({ data }) => {
        if (!cancelled && Array.isArray(data)) {
          setLocales(data);
        }
      })
      .catch(() => {
        // The user may lack the i18n locales permission; the select is then hidden.
      });
    return () => {
      cancelled = true;
    };
  }, [hasI18n, get]);

  if (!hasI18n || locales.length < 2) {
    return null;
  }

  const current = value ?? locales.find((locale) => locale.isDefault)?.code ?? locales[0].code;

  return (
    <SingleSelect
      aria-label={formatMessage({ id: getTranslation('locale.label'), defaultMessage: 'Locale' })}
      size="S"
      value={current}
      onChange={(next: string | number) => onChange(String(next))}
    >
      {locales.map((locale) => (
        <SingleSelectOption key={locale.code} value={locale.code}>
          {locale.name}
        </SingleSelectOption>
      ))}
    </SingleSelect>
  );
};

export { LocaleSelect };
