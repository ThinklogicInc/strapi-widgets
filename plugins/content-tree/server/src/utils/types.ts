export interface FolderRecord {
  id: number;
  name: string;
  path: string;
  order: number;
  parent?: { id: number } | null;
}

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

export interface FolderItemRecord {
  id: number;
  contentType: string;
  entryDocumentId: string;
  order: number;
  folder?: { id: number } | null;
}

export interface EntryRef {
  contentType: string;
  documentId: string;
}

export interface ContentTreeSettings {
  contentTypes: string[];
  maxDepth: number;
}

export interface ActorContext {
  userId?: number | string | null;
}
