import { Filters, useAuth } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';
import type { ContentTypeSchema, ListLayout } from '../adapters/contentManager';
import { buildFilterOptions, getReadableFields } from '../utils/filters';

interface EntryFiltersProps {
  schema: ContentTypeSchema;
  layout: ListLayout;
  /** The trigger and popover; the applied-filter chips are rendered by `EntryFilters.List`. */
  children: React.ReactNode;
}

/**
 * Wraps the admin's filter popover with the same field and operator options the Content
 * Manager list view offers for this type. Writes `filters` to the current page URL.
 */
const EntryFilters = ({ schema, layout, children }: EntryFiltersProps) => {
  const { formatMessage } = useIntl();
  const permissions = useAuth('EntryFilters', (state) => state.permissions);

  const options = React.useMemo(
    () =>
      buildFilterOptions({
        schema,
        layout,
        readableFields: getReadableFields(permissions, schema.uid),
        canReadAdminUsers: false,
        formatMessage,
      }),
    [schema, layout, permissions, formatMessage]
  );

  return <Filters.Root options={options}>{children}</Filters.Root>;
};

EntryFilters.Trigger = Filters.Trigger;
EntryFilters.Popover = Filters.Popover;
EntryFilters.List = Filters.List;

export { EntryFilters };
