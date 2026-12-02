import { Dialog } from '@strapi/design-system';
import { WarningCircle } from '@strapi/icons';
import { ConfirmDialog, useAPIErrorHandler, useNotification } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';

import { useDeleteContentTreeFolderMutation } from '../services/api';
import { getTranslation } from '../utils/getTranslation';

interface DeleteFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: { id: number; name: string } | null;
  parentName: string;
  onDeleted?: () => void;
}

const DeleteFolderDialog = ({
  open,
  onOpenChange,
  folder,
  parentName,
  onDeleted,
}: DeleteFolderDialogProps) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [deleteFolder] = useDeleteContentTreeFolderMutation();

  if (!folder) {
    return null;
  }

  const handleConfirm = async () => {
    const result = await deleteFolder({ id: folder.id });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message: formatMessage({
        id: getTranslation('folder.deleted'),
        defaultMessage: 'Folder deleted',
      }),
    });
    onOpenChange(false);
    onDeleted?.();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <ConfirmDialog
        onConfirm={handleConfirm}
        variant="danger"
        icon={<WarningCircle width="2.4rem" height="2.4rem" fill="danger600" />}
        title={formatMessage({
          id: getTranslation('folder.delete'),
          defaultMessage: 'Delete folder',
        })}
      >
        {formatMessage(
          {
            id: getTranslation('folder.delete.confirm'),
            defaultMessage:
              'Delete "{name}"? Its subfolders and entries move to {parent}. No content is deleted.',
          },
          { name: folder.name, parent: parentName }
        )}
      </ConfirmDialog>
    </Dialog.Root>
  );
};

export { DeleteFolderDialog };
