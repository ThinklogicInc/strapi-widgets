import { Typography } from '@strapi/design-system';
import type { ReactNode } from 'react';

/** Code-like text (log times, JSON, stack traces): the Design System's `Typography` as `<code>`. */
export const Mono = ({ children }: { children: ReactNode }) => (
  <Typography variant="pi" tag="code" style={{ fontFamily: 'monospace' }}>
    {children}
  </Typography>
);
