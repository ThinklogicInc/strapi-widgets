import { describe, expect, it } from 'vitest';
import type { AvailableContentType } from '../types';
import {
  getDepthProblem,
  getTypesHidingPlacements,
  isDraftChanged,
  toggleContentType,
} from './settings';

const type = (uid: string, placedCount: number): AvailableContentType => ({
  uid,
  displayName: uid,
  draftAndPublish: true,
  localized: false,
  placedCount,
});

const PAGE = 'api::page.page';
const FORM = 'api::form.form';
const REDIRECT = 'api::redirect.redirect';

describe('settings page rules', () => {
  it('keeps the enabled order and appends a newly enabled type', () => {
    expect(toggleContentType([REDIRECT, PAGE], FORM, true)).toEqual([REDIRECT, PAGE, FORM]);
    expect(toggleContentType([REDIRECT, PAGE], PAGE, true)).toEqual([REDIRECT, PAGE]);
    expect(toggleContentType([REDIRECT, PAGE, FORM], PAGE, false)).toEqual([REDIRECT, FORM]);
  });

  it('checks the depth limit like the server, including the deepest existing folder', () => {
    const limits = { minMaxDepth: 1, maxMaxDepth: 20, deepestFolderLevel: 3 };
    expect(getDepthProblem(null, limits)).toBe('required');
    expect(getDepthProblem(0, limits)).toBe('range');
    expect(getDepthProblem(21, limits)).toBe('range');
    expect(getDepthProblem(2.5, limits)).toBe('range');
    expect(getDepthProblem(2, limits)).toBe('belowDeepest');
    expect(getDepthProblem(3, limits)).toBeNull();
    expect(getDepthProblem(20, limits)).toBeNull();
    expect(getDepthProblem(1, { ...limits, deepestFolderLevel: 0 })).toBeNull();
  });

  it('lists only types being turned off that have entries in folders', () => {
    const available = [type(PAGE, 12), type(FORM, 0), type(REDIRECT, 4)];
    const hidden = getTypesHidingPlacements([PAGE, FORM, REDIRECT], [PAGE], available);
    expect(hidden.map((t) => t.uid)).toEqual([REDIRECT]);
    // A type that was never enabled is not "turned off".
    expect(getTypesHidingPlacements([PAGE], [], [type(PAGE, 0), type(REDIRECT, 4)])).toEqual([]);
  });

  it('detects changes to the depth, the selection and its order', () => {
    const saved = { contentTypes: [PAGE, FORM], maxDepth: 3 };
    expect(isDraftChanged({ contentTypes: [PAGE, FORM], maxDepth: 3 }, saved)).toBe(false);
    expect(isDraftChanged({ contentTypes: [PAGE, FORM], maxDepth: 4 }, saved)).toBe(true);
    expect(isDraftChanged({ contentTypes: [PAGE], maxDepth: 3 }, saved)).toBe(true);
    expect(isDraftChanged({ contentTypes: [FORM, PAGE], maxDepth: 3 }, saved)).toBe(true);
  });
});
