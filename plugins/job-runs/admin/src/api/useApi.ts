import { useFetchClient } from '@strapi/strapi/admin';
import { useCallback, useEffect, useRef, useState } from 'react';

import { PLUGIN_ID } from '../pluginId';

/** What a page shows while a request is in flight or after it ends (v0.4.1 states). */
export type ApiState<T> =
  | { status: 'loading' }
  | { status: 'ok'; data: T; nextCursor: string | null }
  | { status: 'forbidden' }
  | { status: 'not-found' }
  | { status: 'unavailable' }
  | { status: 'error' };

const LOADING: ApiState<never> = { status: 'loading' };

const fromError = (error: unknown): ApiState<never> => {
  const status = (error as { status?: unknown })?.status;
  if (status === 403) return { status: 'forbidden' };
  // A 400 on a page's own request means its URL holds a malformed job name or run ID.
  if (status === 404 || status === 400) return { status: 'not-found' };
  if (status === 503) return { status: 'unavailable' };
  return { status: 'error' };
};

/**
 * One GET to the plugin's admin API (`/job-runs<path>`), through Strapi's own fetch client (it
 * adds the admin session). `reload()` asks again, showing the loader; `refresh()` asks again
 * quietly for auto-refresh (v0.8.0): what's shown stays until the answer replaces it, and a failed
 * refresh keeps it (the next tick tries again). A newer request always wins. No data library:
 * the pages don't need one (v0.7.0 decision 2).
 */
export const useApi = <T>(path: string | null) => {
  const { get } = useFetchClient();
  // The result remembers which path it answers: right after `path` changes, the previous path's
  // data must not show as this one's (it would be appended twice by "Load more").
  const [result, setResult] = useState<{ path: string | null; state: ApiState<T> }>({
    path: null,
    state: LOADING,
  });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);
  const quietNext = useRef(false);
  const shown = useRef(result);
  shown.current = result;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is a reload trigger
  useEffect(() => {
    if (path === null) return;
    const request = ++latest.current;
    // Quiet only over data already shown for this path; otherwise errors must show.
    const quiet =
      quietNext.current && shown.current.path === path && shown.current.state.status === 'ok';
    quietNext.current = false;
    if (!quiet) setResult({ path, state: LOADING });
    get<{ data: T; meta?: { nextCursor?: string | null } }>(`/${PLUGIN_ID}${path}`)
      .then(({ data: body }) => {
        if (request !== latest.current) return;
        setResult({
          path,
          state: { status: 'ok', data: body.data, nextCursor: body.meta?.nextCursor ?? null },
        });
      })
      .catch((error: unknown) => {
        if (request !== latest.current || quiet) return;
        setResult({ path, state: fromError(error) });
      });
  }, [get, path, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const refresh = useCallback(() => {
    quietNext.current = true;
    setAttempt((n) => n + 1);
  }, []);
  const state: ApiState<T> = result.path === path ? result.state : LOADING;
  return { state, reload, refresh };
};

/**
 * Keeps the last answer for `group` on screen while the next request for it loads (states.md:
 * paging and filtering keep the current content, with a small loader; v0.8.1 review F-020-2).
 * `useApi` itself never does this: a new path's data mustn't be mixed with the previous path's
 * ("Load more"). Errors replace what's kept, and a new `group` (another job) starts empty.
 * `loading` is true while kept rows stand in for the request in flight.
 */
export const useKept = <T>(state: ApiState<T>, group: string) => {
  const [kept, setKept] = useState<{ group: string; state: ApiState<T> } | null>(null);
  useEffect(() => {
    if (state.status === 'ok') setKept({ group, state });
    else if (state.status !== 'loading') setKept(null);
  }, [state, group]);
  if (state.status === 'loading' && kept?.group === group && kept.state.status === 'ok') {
    return { state: kept.state, loading: true };
  }
  return { state, loading: false };
};

/** How an action (a POST) ended: started with a run ID, or refused with the server's reason. */
export type ActionResult =
  | { ok: true; runId: string }
  | { ok: false; status: number | null; reason: string | null; runId: string | null };

interface ActionError {
  status?: number;
  response?: { data?: { error?: { details?: { reason?: unknown; runId?: unknown } } } };
}

/**
 * POSTs to the plugin's admin API ("Run now", "Run maintenance"; spec §11). Never throws: the
 * caller picks a message from the result. A `409` or `503` carries a `reason` (v0.6.0).
 */
export const useAction = () => {
  const { post } = useFetchClient();
  return useCallback(
    async (path: string): Promise<ActionResult> => {
      try {
        const { data: body } = await post<{ data: { runId: string } }>(`/${PLUGIN_ID}${path}`);
        return { ok: true, runId: body.data.runId };
      } catch (error) {
        const { status, response } = (error ?? {}) as ActionError;
        const details = response?.data?.error?.details;
        return {
          ok: false,
          status: typeof status === 'number' ? status : null,
          reason: typeof details?.reason === 'string' ? details.reason : null,
          runId: typeof details?.runId === 'string' ? details.runId : null,
        };
      }
    },
    [post]
  );
};

/** Builds a query string from the defined values; arrays repeat the key. */
export const query = (params: Record<string, string | string[] | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    for (const item of Array.isArray(value) ? value : [value]) search.append(key, item);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};
