import * as React from 'react';

import { EXPANDED_FOLDERS_STORAGE_KEY } from '../constants';

/**
 * Which folders this browser has expanded, shared by every tree on the page (sidebar and move
 * dialog) and across tabs through localStorage. Never sent to the server.
 */

const read = (): Set<number> => {
  try {
    const raw = window.localStorage.getItem(EXPANDED_FOLDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => Number.isInteger(id)) : []);
  } catch {
    return new Set();
  }
};

const write = (ids: Set<number>) => {
  try {
    window.localStorage.setItem(EXPANDED_FOLDERS_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Storage may be unavailable (private mode); expansion then lasts for this page load only.
  }
};

let current: Set<number> | null = null;
const listeners = new Set<() => void>();

const getSnapshot = (): Set<number> => {
  if (current === null) {
    current = read();
  }
  return current;
};

const publish = (next: Set<number>) => {
  current = next;
  write(next);
  for (const listener of listeners) listener();
};

const onStorage = (event: StorageEvent) => {
  if (event.key === EXPANDED_FOLDERS_STORAGE_KEY) {
    current = read();
    for (const listener of listeners) listener();
  }
};

const subscribe = (listener: () => void) => {
  if (listeners.size === 0) {
    window.addEventListener('storage', onStorage);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener('storage', onStorage);
    }
  };
};

const toggle = (id: number) => {
  const next = new Set(getSnapshot());
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  publish(next);
};

const expandMany = (ids: number[]) => {
  const snapshot = getSnapshot();
  if (ids.every((id) => snapshot.has(id))) {
    return;
  }
  publish(new Set([...snapshot, ...ids]));
};

export const useExpandedFolders = () => {
  const expanded = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // `toggle` and `expandMany` are module functions, so their identity never changes.
  return { expanded, toggle, expandMany };
};
