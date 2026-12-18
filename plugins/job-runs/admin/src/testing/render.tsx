import { DesignSystemProvider } from '@strapi/design-system';
import { cleanup, type RenderOptions, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach } from 'vitest';

import messages from '../translations/en.json';
import { getTranslation } from '../utils/getTranslation';

// jsdom lacks what the Design System's Radix parts (Select, Tooltip) call on elements.
if (typeof window !== 'undefined') {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView ??= () => {};
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => {};
  window.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// Vitest runs without globals, so Testing Library can't register its own cleanup.
afterEach(cleanup);

/** The plugin's English messages, prefixed like `registerTrads` does in the admin. */
const prefixed = Object.fromEntries(
  Object.entries(messages).map(([key, value]) => [getTranslation(key), value])
);

/** Where navigation ended up, for any path the page under test doesn't match. */
const Elsewhere = () => <output aria-label="location">{useLocation().pathname}</output>;

/**
 * Renders a page the way the Strapi admin does, minus the admin app itself: the Design System
 * theme, the plugin's translations and a router at `path`. Test code only (not in the build).
 */
export const renderPage = (
  ui: ReactElement,
  { path = '/', route = '/', ...options }: { path?: string; route?: string } & RenderOptions = {}
) =>
  render(
    <DesignSystemProvider locale="en">
      <IntlProvider locale="en" messages={prefixed} defaultLocale="en" onError={() => {}}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={route} element={ui} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
        </MemoryRouter>
      </IntlProvider>
    </DesignSystemProvider>,
    options
  );
