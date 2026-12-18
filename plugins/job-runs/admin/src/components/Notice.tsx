import { Box, Flex, Typography } from '@strapi/design-system';
import { Information, WarningCircle } from '@strapi/icons';
import type { ReactNode } from 'react';

export type NoticeVariant = 'danger' | 'default' | 'warning';

/** The Design System `Alert`'s tokens for each variant (Design System 2.2.4). */
const LOOK = {
  danger: { background: 'danger100', border: 'danger200', icon: 'danger700', Icon: WarningCircle },
  warning: {
    background: 'warning100',
    border: 'warning200',
    icon: 'warning700',
    Icon: WarningCircle,
  },
  default: {
    background: 'primary100',
    border: 'primary200',
    icon: 'primary700',
    Icon: Information,
  },
} as const;

/**
 * A panel that looks like the Design System's `Alert` but can't be closed (UI-034, UI-038, UI-039;
 * v0.8.1 review). `Alert` always renders its close button, so without `onClose` it showed an
 * unnamed button that did nothing (axe: button-name).
 *
 * No live-region role, on purpose: these panels describe the run the page shows and arrive with
 * it, so they're read in order with the rest of the page. `Alert`'s `role="alert"` (danger) would
 * interrupt the screen reader as soon as the run loads; the page's own polite status already says
 * "Run finished" when a live run ends.
 */
export const Notice = ({
  variant = 'default',
  title,
  children,
}: {
  variant?: NoticeVariant;
  title?: string;
  children: ReactNode;
}) => {
  const { background, border, icon, Icon } = LOOK[variant];
  return (
    <Flex
      alignItems="flex-start"
      background={background}
      borderColor={border}
      shadow="filterShadow"
      gap={3}
      hasRadius
      padding={5}
      paddingRight={6}
      data-variant={variant}
    >
      <Box height="2rem" width="2rem" shrink={0}>
        <Icon aria-hidden focusable={false} fill={icon} width="100%" height="100%" />
      </Box>
      <Flex alignItems="start" gap={1} wrap="wrap" width="100%">
        {title && (
          <Typography tag="p" fontWeight="bold" textColor="neutral800">
            {title}
          </Typography>
        )}
        <Typography tag="p" textColor="neutral800">
          {children}
        </Typography>
      </Flex>
    </Flex>
  );
};
