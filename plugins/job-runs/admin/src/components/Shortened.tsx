import { Flex, Tooltip, Typography } from '@strapi/design-system';

import { CopyButton } from './CopyButton';

/**
 * A long value shown shortened (v0.4.1 Q7), with the full value in a tooltip and as its accessible
 * name, and an optional copy button.
 */
export const Shortened = ({
  value,
  shown,
  copyLabel,
}: {
  value: string;
  shown: string;
  copyLabel?: string;
}) => (
  <Flex gap={1} alignItems="center">
    <Tooltip label={value}>
      <Typography aria-label={value}>{shown}</Typography>
    </Tooltip>
    {copyLabel && <CopyButton value={value} label={copyLabel} />}
  </Flex>
);
