import type { AvailableContentType, ContentTreeSettings } from '../types';

export interface SettingsDraft {
  contentTypes: string[];
  /** Null while the depth field is empty. */
  maxDepth: number | null;
}

/**
 * Turns a content type on or off, keeping the order of the types already enabled (it decides the
 * order of types in the folder view) and adding a newly enabled type at the end.
 */
export const toggleContentType = (selected: string[], uid: string, enabled: boolean): string[] => {
  if (enabled) {
    return selected.includes(uid) ? selected : [...selected, uid];
  }
  return selected.filter((candidate) => candidate !== uid);
};

export type DepthProblem = 'required' | 'range' | 'belowDeepest';

/** Mirrors the server: an integer within the allowed range and not below the deepest folder. */
export const getDepthProblem = (
  maxDepth: number | null,
  settings: Pick<ContentTreeSettings, 'minMaxDepth' | 'maxMaxDepth' | 'deepestFolderLevel'>
): DepthProblem | null => {
  if (maxDepth === null) {
    return 'required';
  }
  if (
    !Number.isInteger(maxDepth) ||
    maxDepth < settings.minMaxDepth ||
    maxDepth > settings.maxMaxDepth
  ) {
    return 'range';
  }
  return maxDepth < settings.deepestFolderLevel ? 'belowDeepest' : null;
};

/**
 * Types the draft turns off that have entries placed in folders. Those entries leave the tree;
 * their placements are kept and come back when the type is enabled again.
 */
export const getTypesHidingPlacements = (
  saved: string[],
  draft: string[],
  available: AvailableContentType[]
): AvailableContentType[] =>
  available.filter(
    (type) => saved.includes(type.uid) && !draft.includes(type.uid) && type.placedCount > 0
  );

export const isDraftChanged = (
  draft: SettingsDraft,
  saved: Pick<ContentTreeSettings, 'contentTypes' | 'maxDepth'>
): boolean =>
  draft.maxDepth !== saved.maxDepth ||
  draft.contentTypes.length !== saved.contentTypes.length ||
  draft.contentTypes.some((uid, index) => saved.contentTypes[index] !== uid);
