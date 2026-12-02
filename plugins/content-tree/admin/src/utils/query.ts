import type { ItemsQuery } from '../types';

export interface PageQuery {
  type?: string;
  page?: string | number;
  pageSize?: string | number;
  sort?: string;
  _q?: string;
  filters?: unknown;
  plugins?: { i18n?: { locale?: string }; [key: string]: unknown };
  [key: string]: unknown;
}

export const getLocale = (query: PageQuery | undefined): string | undefined =>
  query?.plugins?.i18n?.locale;

export const hasAppliedFilters = (query: PageQuery | undefined): boolean => {
  const filters = query?.filters as { $and?: unknown[] } | undefined;
  return Boolean(filters?.$and?.length);
};

/** Params sent to the items endpoint for the single-type (full) view. */
export const buildFullQuery = (query: PageQuery, defaultSort: string): ItemsQuery => {
  const locale = getLocale(query);
  const params: ItemsQuery = {
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 10,
  };
  if (query.sort) {
    params.sort = String(query.sort);
  } else if (query._q || hasAppliedFilters(query)) {
    params.sort = defaultSort;
  }
  if (query._q) {
    params._q = String(query._q);
  }
  if (hasAppliedFilters(query)) {
    params.filters = query.filters;
  }
  if (locale) {
    params.locale = locale;
  }
  return params;
};

export const defaultSortFor = (settings: { defaultSortBy?: string; defaultSortOrder?: string }) =>
  settings.defaultSortBy ? `${settings.defaultSortBy}:${settings.defaultSortOrder ?? 'ASC'}` : '';
