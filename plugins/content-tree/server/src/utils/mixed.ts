/**
 * Pure helpers for the mixed folder list: one list of entries of any enabled content type with
 * the same columns (name, type, status, last edited by, last edited).
 */

export interface MixedEntry {
  contentType: string;
  typeName: string;
  documentId: string;
  name: string;
  status: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  locale: string | null;
}

export interface PageResult<T> {
  results: T[];
  pagination: { page: number; pageSize: number; pageCount: number; total: number };
}

const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/** Display name of an entry from the configured name field, with sensible fallbacks. */
export const resolveName = (row: Record<string, any>, nameField: string | undefined): string => {
  const candidates = [nameField, 'title', 'name', 'label', 'slug', 'documentId', 'id'].filter(
    (field): field is string => Boolean(field)
  );
  for (const field of candidates) {
    const value = row[field];
    if (isEmpty(value)) {
      continue;
    }
    if (typeof value === 'object') {
      const nested = (value as any).name ?? (value as any).title ?? (value as any).id;
      if (!isEmpty(nested)) {
        return String(nested);
      }
      continue;
    }
    return String(value);
  }
  return '';
};

/** "Firstname Lastname", falling back to username or email, as the Content Manager does. */
export const displayUser = (user: any): string | null => {
  if (!user || typeof user !== 'object') {
    return null;
  }
  const name = [user.firstname, user.lastname].filter(Boolean).join(' ').trim();
  return name || user.username || user.email || null;
};

export const toMixedEntry = (
  row: Record<string, any>,
  contentType: string,
  typeName: string,
  nameField: string | undefined,
  hasDraftAndPublish: boolean
): MixedEntry => ({
  contentType,
  typeName,
  documentId: String(row.documentId),
  name: resolveName(row, nameField),
  status: hasDraftAndPublish ? (row.status ?? 'draft') : null,
  updatedAt: row.updatedAt ?? null,
  updatedBy: displayUser(row.updatedBy),
  locale: row.locale ?? null,
});

/** Merges lists that are each sorted by `updatedAt` descending into one such list. */
export const mergeByUpdatedAtDesc = (lists: MixedEntry[][]): MixedEntry[] => {
  const time = (entry: MixedEntry) => (entry.updatedAt ? Date.parse(entry.updatedAt) : 0);
  return lists
    .flat()
    .sort(
      (a, b) =>
        time(b) - time(a) ||
        a.name.localeCompare(b.name) ||
        a.documentId.localeCompare(b.documentId)
    );
};

/** Orders entries by the position of their key in `order`; unknown keys go last, stable. */
export const orderByKeys = <T>(items: T[], keyOf: (item: T) => string, order: string[]): T[] => {
  const position = new Map(order.map((key, index) => [key, index]));
  return items
    .map((item, index) => ({
      item,
      index,
      pos: position.get(keyOf(item)) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => a.pos - b.pos || a.index - b.index)
    .map(({ item }) => item);
};

export const paginate = <T>(items: T[], page: number, pageSize: number): PageResult<T> => {
  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    results: items.slice(start, start + pageSize),
    pagination: { page, pageSize, pageCount: Math.ceil(total / pageSize), total },
  };
};

export const entryKey = (contentType: string, documentId: string) => `${contentType}:${documentId}`;
