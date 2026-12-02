import { MAX_FOLDER_NAME_LENGTH } from '../constants';
import { ValidationError } from './errors';
import type { EntryRef } from './types';

/** Content type uids look like "api::page.page" or "plugin::users-permissions.user". */
const CONTENT_TYPE_UID_PATTERN = /^[a-z0-9-]+::[a-z0-9-]+\.[a-z0-9-]+$/i;

/** Strapi document ids are 24-character alphanumerics, but accept any safe identifier. */
const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const normalizeFolderName = (value: unknown): string => {
  if (typeof value !== 'string') {
    throw new ValidationError('Folder name is required');
  }
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length === 0) {
    throw new ValidationError('Folder name is required');
  }
  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    throw new ValidationError(`Folder name must be at most ${MAX_FOLDER_NAME_LENGTH} characters`);
  }
  return name;
};

export const parseFolderId = (value: unknown, { allowNull = false } = {}): number | null => {
  if (value === null || value === undefined || value === '' || value === 'root') {
    if (allowNull) {
      return null;
    }
    throw new ValidationError('Folder id is required');
  }
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new ValidationError('Folder id must be a positive integer');
  }
  return id;
};

export const parseOrder = (value: unknown): number => {
  const order = Number(value);
  if (!Number.isInteger(order) || order < 0) {
    throw new ValidationError('Order must be a non-negative integer');
  }
  return order;
};

export const assertContentTypeUid = (value: unknown): string => {
  if (typeof value !== 'string' || !CONTENT_TYPE_UID_PATTERN.test(value)) {
    throw new ValidationError('Invalid content type uid');
  }
  return value;
};

export const assertDocumentId = (value: unknown): string => {
  if (typeof value !== 'string' || !DOCUMENT_ID_PATTERN.test(value)) {
    throw new ValidationError('Invalid document id');
  }
  return value;
};

export const parseEntryRefs = (value: unknown, max: number): EntryRef[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError('At least one entry is required');
  }
  if (value.length > max) {
    throw new ValidationError(`At most ${max} entries can be processed at once`);
  }
  const seen = new Set<string>();
  return value.map((entry) => {
    const contentType = assertContentTypeUid(entry?.contentType);
    const documentId = assertDocumentId(entry?.documentId);
    const key = `${contentType}:${documentId}`;
    if (seen.has(key)) {
      throw new ValidationError('Duplicate entry in request');
    }
    seen.add(key);
    return { contentType, documentId };
  });
};

export const clampPageSize = (value: unknown, fallback: number, max: number): number => {
  const size = Number(value);
  if (!Number.isInteger(size) || size < 1) {
    return fallback;
  }
  return Math.min(size, max);
};

export const parsePage = (value: unknown): number => {
  const page = Number(value);
  if (!Number.isInteger(page) || page < 1) {
    return 1;
  }
  return page;
};
