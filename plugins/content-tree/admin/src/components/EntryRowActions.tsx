import { Menu } from '@strapi/design-system';
import { ArrowDown, ArrowUp, ExternalLink, Folder, More, Pencil } from '@strapi/icons';
import { useIntl } from 'react-intl';
import { useHref, useNavigate } from 'react-router-dom';

import { getTranslation } from '../utils/getTranslation';
import { editEntryRoute } from '../utils/routes';

export interface EntryRowActionsProps {
  contentType: string;
  documentId: string;
  locale?: string;
  canMove: boolean;
  canReorder: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: () => void;
  onReorder: (direction: -1 | 1) => void;
}

/** Row menu shared by the mixed folder list and the single-type table. */
const EntryRowActions = ({
  contentType,
  documentId,
  locale,
  canMove,
  canReorder,
  canMoveUp,
  canMoveDown,
  onMove,
  onReorder,
}: EntryRowActionsProps) => {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const editRoute = editEntryRoute(contentType, documentId, locale);
  const href = useHref(editRoute);

  return (
    <Menu.Root>
      <Menu.Trigger
        variant="ghost"
        size="S"
        paddingLeft={2}
        paddingRight={2}
        aria-label={formatMessage({
          id: getTranslation('entry.actions'),
          defaultMessage: 'Entry actions',
        })}
      >
        <More aria-hidden focusable={false} />
      </Menu.Trigger>
      <Menu.Content>
        <Menu.Item startIcon={<Pencil />} onSelect={() => navigate(editRoute)}>
          {formatMessage({ id: getTranslation('entry.open'), defaultMessage: 'Open' })}
        </Menu.Item>
        <Menu.Item
          startIcon={<ExternalLink />}
          onSelect={() => window.open(href, '_blank', 'noopener,noreferrer')}
        >
          {formatMessage({
            id: getTranslation('entry.openNewTab'),
            defaultMessage: 'Open in new tab',
          })}
        </Menu.Item>
        {canMove && (
          <Menu.Item startIcon={<Folder />} onSelect={onMove}>
            {formatMessage({
              id: getTranslation('entry.moveTo'),
              defaultMessage: 'Move to folder',
            })}
          </Menu.Item>
        )}
        {canMove && canReorder && (
          <>
            <Menu.Item startIcon={<ArrowUp />} disabled={!canMoveUp} onSelect={() => onReorder(-1)}>
              {formatMessage({ id: getTranslation('entry.moveUp'), defaultMessage: 'Move up' })}
            </Menu.Item>
            <Menu.Item
              startIcon={<ArrowDown />}
              disabled={!canMoveDown}
              onSelect={() => onReorder(1)}
            >
              {formatMessage({ id: getTranslation('entry.moveDown'), defaultMessage: 'Move down' })}
            </Menu.Item>
          </>
        )}
      </Menu.Content>
    </Menu.Root>
  );
};

export { EntryRowActions };
