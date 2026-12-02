export interface FolderNode {
  id: number;
  name: string;
  path: string;
  order: number;
  parentId: number | null;
  depth: number;
  itemCount: number;
  children: FolderNode[];
}

export interface FolderRecord {
  id: number;
  name: string;
  path: string;
  order: number;
  parent?: { id: number } | null;
}

export interface EnabledContentType {
  uid: string;
  displayName: string;
  draftAndPublish: boolean;
  localized: boolean;
}

export interface SummaryContentType extends EnabledContentType {
  count: number;
}

export interface SummaryChild {
  id: number;
  name: string;
  itemCount: number;
  childCount: number;
  depth: number;
}

export interface FolderSummary {
  folder: FolderRecord | null;
  ancestors: FolderRecord[];
  children: SummaryChild[];
  maxDepth: number;
  types: SummaryContentType[];
}

export interface EntryRef {
  contentType: string;
  documentId: string;
}

export interface Placement {
  folder: FolderRecord;
  ancestors: FolderRecord[];
  order: number;
}

export interface PlacementLookup {
  enabled: boolean;
  placement: Placement | null;
}

export interface AvailableContentType extends EnabledContentType {
  /** Entries of this type placed in folders (kept while the type is disabled). */
  placedCount: number;
}

export interface ContentTreeSettings {
  contentTypes: string[];
  maxDepth: number;
  enabledContentTypes: EnabledContentType[];
  availableContentTypes: AvailableContentType[];
  /** Depth of the deepest existing folder, 0 when there are none. */
  deepestFolderLevel: number;
  minMaxDepth: number;
  maxMaxDepth: number;
}

export interface OrphanReport {
  /** Placements whose content type no longer exists. */
  missingContentType: Array<{ id: number; contentType: string }>;
  /** Placements whose entry was deleted. */
  missingEntry: Array<{ id: number; contentType: string }>;
}

export interface Pagination {
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
}

export interface EntryRow {
  id: number | string;
  documentId: string;
  status?: string;
  locale?: string | null;
  [key: string]: unknown;
}

export interface ItemsResponse {
  results: EntryRow[];
  pagination: Pagination;
}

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

export interface MixedEntriesResponse {
  results: MixedEntry[];
  pagination: Pagination;
}

export interface MixedEntriesQuery {
  page?: number | string;
  pageSize?: number | string;
  _q?: string;
  locale?: string;
}

export interface ItemsQuery {
  page?: number | string;
  pageSize?: number | string;
  sort?: string;
  _q?: string;
  filters?: unknown;
  locale?: string;
}
