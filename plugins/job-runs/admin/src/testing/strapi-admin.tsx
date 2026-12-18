/**
 * Stand-in for `@strapi/strapi/admin` in the admin component tests (aliased in vitest.config.mts):
 * the real module is the whole admin app. The page layout parts render plainly,
 * `useFetchClient()` answers from `setResponses()` (GETs by path, POSTs as `POST <path>`), so tests
 * see exactly what each page asks for, `useNotification()` records what it would show, and
 * `useRBAC()` answers from `setPermissions()`. Test code only (not in the build).
 */
import type { ReactNode } from 'react';

/**
 * A success body, or an error status with Strapi's error body (`{ error: { details } }`). With
 * `until`, the answer waits for that promise, so a test can look at the page mid-request.
 */
type Answer = ({ body: unknown } | { status: number; body?: unknown }) & {
  until?: Promise<unknown>;
};
const answers = new Map<string, Answer>();
/** Every request, in order: GETs as their path, POSTs as `POST <path>`. */
export const requests: string[] = [];

/** Answers for paths under `/job-runs` (exact match, query string included); clears requests. */
export const setResponses = (map: Record<string, Answer>) => {
  answers.clear();
  requests.length = 0;
  setAnswers(map);
};

/** Adds or replaces answers without clearing the others or the request log (later polls). */
export const setAnswers = (map: Record<string, Answer>) => {
  for (const [path, answer] of Object.entries(map)) answers.set(path, answer);
};

const answer = async (key: string) => {
  requests.push(key);
  const found = answers.get(key);
  if (!found) throw Object.assign(new Error(`no test response for ${key}`), { status: 500 });
  if (found.until) await found.until;
  if ('status' in found) {
    throw Object.assign(new Error(`HTTP ${found.status}`), {
      status: found.status,
      response: { data: found.body },
    });
  }
  return { data: found.body };
};
const client = {
  get: (url: string) => answer(url),
  post: (url: string) => answer(`POST ${url}`),
};
export const useFetchClient = () => client;

export interface ShownNotification {
  type?: string;
  message?: string;
  link?: { url: string; label: string };
}
/** What `toggleNotification` was called with, in order. */
export const notifications: ShownNotification[] = [];
const toggleNotification = (shown: ShownNotification) => {
  notifications.push(shown);
};
export const useNotification = () => ({ toggleNotification });

let allowed: Record<string, boolean> = {};
/** The actions the signed-in admin may take, as `useRBAC` reports them (`canTrigger`, …). */
export const setPermissions = (actions: Record<string, boolean>) => {
  allowed = actions;
  notifications.length = 0;
};
export const useRBAC = () => ({ allowedActions: allowed, isLoading: false });

const Main = ({ children }: { children: ReactNode }) => <main>{children}</main>;
export const Page = {
  Main,
  Title: () => null,
  Loading: ({ children }: { children?: ReactNode }) => <p role="status">{children ?? 'Loading'}</p>,
  NoPermissions: () => <p>You don't have the permissions to access that content</p>,
  Error: () => <p>Page error</p>,
};

export const Layouts = {
  Root: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Header: ({
    title,
    subtitle,
    navigationAction,
    primaryAction,
    secondaryAction,
  }: {
    title: string;
    subtitle?: ReactNode;
    navigationAction?: ReactNode;
    primaryAction?: ReactNode;
    secondaryAction?: ReactNode;
  }) => (
    <header>
      {navigationAction}
      <h1>{title}</h1>
      {secondaryAction}
      {primaryAction}
      {subtitle && <div>{subtitle}</div>}
    </header>
  ),
  Content: ({ children }: { children: ReactNode }) => <div>{children}</div>,
};
