import { IconButton } from '@strapi/design-system';
import { Duplicate } from '@strapi/icons';
import { useEffect, useRef, useState } from 'react';

import { useT } from '../utils/useT';

/** Copies `value`; its label says "Copied" for a moment once it worked (v0.4.1 Q7). */
export const CopyButton = ({ value, label }: { value: string; label: string }) => {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard access (an insecure origin): the value is still in its tooltip.
    }
  };
  return (
    <IconButton
      label={copied ? t('copied', 'Copied') : label}
      variant="ghost"
      size="XS"
      onClick={copy}
    >
      <Duplicate />
    </IconButton>
  );
};
