import { MenuItem, SimpleMenu } from '@strapi/design-system';
import { ArrowDown, ArrowUp, Folder, Pencil, Trash } from '@strapi/icons';
import { useAPIErrorHandler, useNotification } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';

import { useUpdateContentTreeFolderMutation } from '../services/api';
import type { FolderNode } from '../types';
import { getTranslation } from '../utils/getTranslation';

interface FolderActionsMenuProps {
  folder: FolderNode;
  /** Position of the folder among its siblings and how many siblings there are. */
  index: number;
  siblingCount: number;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
}

/** "Folder actions" menu in the folder page header: rename, move to, move up/down, delete. */
const FolderActionsMenu = ({
  folder,
  index,
  siblingCount,
  onRename,
  onMove,
  onDelete,
}: FolderActionsMenuProps) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [updateFolder] = useUpdateContentTreeFolderMutation();

  const reorder = async (direction: -1 | 1) => {
    const result = await updateFolder({ id: folder.id, order: index + direction });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message: formatMessage({
        id: getTranslation('folder.reordered'),
        defaultMessage: 'Folder order updated',
      }),
    });
  };

  return (
    <SimpleMenu
      variant="tertiary"
      label={formatMessage({
        id: getTranslation('folder.actions'),
        defaultMessage: 'Folder actions',
      })}
    >
      <MenuItem startIcon={<Pencil />} onSelect={onRename}>
        {formatMessage({ id: getTranslation('folder.rename'), defaultMessage: 'Rename' })}
      </MenuItem>
      <MenuItem startIcon={<Folder />} onSelect={onMove}>
        {formatMessage({ id: getTranslation('folder.move'), defaultMessage: 'Move to…' })}
      </MenuItem>
      <MenuItem startIcon={<ArrowUp />} disabled={index <= 0} onSelect={() => reorder(-1)}>
        {formatMessage({ id: getTranslation('folder.moveUp'), defaultMessage: 'Move up' })}
      </MenuItem>
      <MenuItem
        startIcon={<ArrowDown />}
        disabled={index < 0 || index >= siblingCount - 1}
        onSelect={() => reorder(1)}
      >
        {formatMessage({ id: getTranslation('folder.moveDown'), defaultMessage: 'Move down' })}
      </MenuItem>
      <MenuItem startIcon={<Trash />} variant="danger" onSelect={onDelete}>
        {formatMessage({ id: getTranslation('folder.delete'), defaultMessage: 'Delete folder' })}
      </MenuItem>
    </SimpleMenu>
  );
};

export { FolderActionsMenu };
