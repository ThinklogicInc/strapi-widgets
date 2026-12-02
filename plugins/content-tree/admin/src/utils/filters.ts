/**
 * Filter options for a content type, mirroring the Content Manager list view so the filter
 * popover offers the same fields and operators editors already know.
 */
import type { Filters } from '@strapi/strapi/admin';
import type { ContentTypeSchema, ListLayout } from '../adapters/contentManager';
import { CM_READ_ACTION } from '../constants';

type Operator = { label: string; value: string };
type FormatMessage = (descriptor: { id: string; defaultMessage: string }) => string;

/** Attribute types the Content Manager never offers as filters. */
export const NOT_ALLOWED_FILTERS = [
  'json',
  'component',
  'media',
  'richtext',
  'dynamiczone',
  'password',
  'blocks',
];

const DEFAULT_ALLOWED_FILTERS = ['createdAt', 'updatedAt'];

const op = (formatMessage: FormatMessage, value: string, defaultMessage: string): Operator => ({
  value,
  label: formatMessage({ id: `components.FilterOptions.FILTER_TYPES.${value}`, defaultMessage }),
});

export const getOperators = (formatMessage: FormatMessage, type: string): Operator[] => {
  const base = [
    op(formatMessage, '$eq', 'is'),
    op(formatMessage, '$ne', 'is not'),
    op(formatMessage, '$null', 'is null'),
    op(formatMessage, '$notNull', 'is not null'),
  ];
  const numeric = [
    op(formatMessage, '$gt', 'is greater than'),
    op(formatMessage, '$gte', 'is greater than or equal to'),
    op(formatMessage, '$lt', 'is less than'),
    op(formatMessage, '$lte', 'is less than or equal to'),
  ];
  const caseInsensitive = [
    op(formatMessage, '$eqi', 'is (case insensitive)'),
    op(formatMessage, '$nei', 'is not (case insensitive)'),
  ];
  const contains = [
    op(formatMessage, '$contains', 'contains'),
    op(formatMessage, '$containsi', 'contains (case insensitive)'),
    op(formatMessage, '$notContains', 'not contains'),
    op(formatMessage, '$notContainsi', 'not contains (case insensitive)'),
  ];
  const stringParse = [
    op(formatMessage, '$startsWith', 'starts with'),
    op(formatMessage, '$startsWithi', 'starts with (case insensitive)'),
    op(formatMessage, '$endsWith', 'ends with'),
    op(formatMessage, '$endsWithi', 'ends with (case insensitive)'),
  ];

  switch (type) {
    case 'email':
    case 'text':
    case 'string':
      return [...base, ...caseInsensitive, ...contains, ...stringParse];
    case 'float':
    case 'integer':
    case 'biginteger':
    case 'decimal':
      return [...base, ...numeric];
    case 'time':
    case 'date':
      return [...base, ...numeric, ...contains];
    case 'datetime':
      return [...base, ...numeric];
    case 'enumeration':
      return base;
    default:
      return [...base, ...caseInsensitive];
  }
};

/** Fields the current user may read on a content type, from the admin permissions. */
export const getReadableFields = (
  permissions: Array<{ action: string; subject?: string | null; properties?: any }>,
  uid: string
): string[] => {
  const permission = permissions.find(
    (candidate) => candidate.action === CM_READ_ACTION && candidate.subject === uid
  );
  return (permission?.properties?.fields as string[] | undefined) ?? [];
};

export interface BuildFilterOptionsArgs {
  schema: ContentTypeSchema;
  layout: ListLayout;
  readableFields: string[];
  canReadAdminUsers: boolean;
  formatMessage: FormatMessage;
}

const relationMainField = (attribute: any, metadataMainField: string | undefined) => {
  if (attribute.type !== 'relation' && attribute.type !== 'component') {
    return undefined;
  }
  return { name: metadataMainField || 'id', type: metadataMainField ? 'string' : 'integer' };
};

export const buildFilterOptions = ({
  schema,
  layout,
  readableFields,
  canReadAdminUsers,
  formatMessage,
}: BuildFilterOptionsArgs): Filters.Filter[] => {
  const attributes = schema.attributes ?? {};
  const metadatas = (layout.metadatas ?? {}) as Record<string, any>;

  const allowedFields = readableFields.filter((field) => {
    const attribute = attributes[field];
    return attribute?.type && !NOT_ALLOWED_FILTERS.includes(attribute.type);
  });

  const names = Array.from(
    new Set([
      'id',
      'documentId',
      ...allowedFields,
      ...DEFAULT_ALLOWED_FILTERS,
      ...(canReadAdminUsers ? ['createdBy', 'updatedBy'] : []),
    ])
  );

  const options: Filters.Filter[] = [];

  for (const name of names) {
    const attribute = attributes[name];
    if (!attribute || NOT_ALLOWED_FILTERS.includes(attribute.type)) {
      continue;
    }

    const metadata = metadatas[name] ?? {};
    const label: string = metadata.label || name;
    const isAdminUserRelation = attribute.type === 'relation' && attribute.target === 'admin::user';

    if (isAdminUserRelation) {
      // Admin user filters need the users list to render display names; keep them out of v1.
      continue;
    }

    const filter: Filters.Filter = {
      name,
      label,
      type: attribute.type,
      mainField: relationMainField(attribute, metadata.mainField) as Filters.Filter['mainField'],
      operators: getOperators(
        formatMessage,
        attribute.type === 'relation' ? (metadata.mainField ? 'string' : 'integer') : attribute.type
      ),
    };

    if (attribute.type === 'enumeration' && Array.isArray(attribute.enum)) {
      filter.options = attribute.enum.map((value: string) => ({ label: value, value }));
    }

    options.push(filter);
  }

  if (schema.options?.draftAndPublish === true) {
    options.push({
      name: '__status',
      type: 'enumeration',
      label: formatMessage({
        id: 'content-manager.containers.list.filters.status',
        defaultMessage: 'Status',
      }),
      operators: [op(formatMessage, '$eq', 'is')],
      options: [
        {
          label: formatMessage({
            id: 'content-manager.containers.List.statusFilter.draft',
            defaultMessage: 'Draft (never published)',
          }),
          value: 'draft',
        },
        {
          label: formatMessage({
            id: 'content-manager.containers.List.statusFilter.published',
            defaultMessage: 'Published (all)',
          }),
          value: 'published',
        },
        {
          label: formatMessage({
            id: 'content-manager.containers.List.statusFilter.publishedModified',
            defaultMessage: 'Published (modified)',
          }),
          value: 'published-modified',
        },
        {
          label: formatMessage({
            id: 'content-manager.containers.List.statusFilter.publishedUnmodified',
            defaultMessage: 'Published (unmodified)',
          }),
          value: 'published-unmodified',
        },
      ],
    });
  }

  return options.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
};
