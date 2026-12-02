import { Button, Field, Modal, TextInput, Typography } from '@strapi/design-system';
import { useAPIErrorHandler, useNotification } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import {
  useCreateContentTreeFolderMutation,
  useUpdateContentTreeFolderMutation,
} from '../services/api';
import { getTranslation } from '../utils/getTranslation';

export type FolderFormMode =
  | { kind: 'create'; parentId: number | null; parentName: string }
  | { kind: 'rename'; id: number; name: string };

interface FolderFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: FolderFormMode | null;
}

const FolderFormDialog = ({ open, onOpenChange, mode }: FolderFormDialogProps) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [name, setName] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const [createFolder, { isLoading: isCreating }] = useCreateContentTreeFolderMutation();
  const [updateFolder, { isLoading: isRenaming }] = useUpdateContentTreeFolderMutation();
  const isSubmitting = isCreating || isRenaming;

  React.useEffect(() => {
    if (open) {
      setName(mode?.kind === 'rename' ? mode.name : '');
      setError(null);
    }
  }, [open, mode]);

  if (!mode) {
    return null;
  }

  const title =
    mode.kind === 'create'
      ? formatMessage({
          id: getTranslation('folder.create.title'),
          defaultMessage: 'Create folder',
        })
      : formatMessage({
          id: getTranslation('folder.rename.title'),
          defaultMessage: 'Rename folder',
        });

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError(
        formatMessage({
          id: getTranslation('folder.name.required'),
          defaultMessage: 'Enter a folder name',
        })
      );
      return;
    }

    const result =
      mode.kind === 'create'
        ? await createFolder({ name: trimmed, parentId: mode.parentId })
        : await updateFolder({ id: mode.id, name: trimmed });

    if ('error' in result) {
      setError(formatAPIError(result.error as any));
      return;
    }

    toggleNotification({
      type: 'success',
      message: formatMessage({
        id: getTranslation(mode.kind === 'create' ? 'folder.created' : 'folder.renamed'),
        defaultMessage: mode.kind === 'create' ? 'Folder created' : 'Folder renamed',
      }),
    });
    onOpenChange(false);
  };

  return (
    <Modal.Root open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <form onSubmit={handleSubmit}>
          <Modal.Header>
            <Modal.Title>{title}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {mode.kind === 'create' && (
              <Typography variant="pi" textColor="neutral600" tag="p" paddingBottom={4}>
                {formatMessage({
                  id: getTranslation('folder.parent.label'),
                  defaultMessage: 'Parent folder',
                })}
                {': '}
                {mode.parentName}
              </Typography>
            )}
            <Field.Root name="name" error={error ?? undefined} required>
              <Field.Label>
                {formatMessage({ id: getTranslation('folder.name.label'), defaultMessage: 'Name' })}
              </Field.Label>
              <TextInput
                autoFocus
                value={name}
                maxLength={120}
                placeholder={formatMessage({
                  id: getTranslation('folder.name.placeholder'),
                  defaultMessage: 'Folder name',
                })}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                  setName(event.target.value);
                  setError(null);
                }}
              />
              <Field.Error />
            </Field.Root>
          </Modal.Body>
          <Modal.Footer>
            <Modal.Close>
              <Button variant="tertiary" type="button">
                {formatMessage({ id: getTranslation('common.cancel'), defaultMessage: 'Cancel' })}
              </Button>
            </Modal.Close>
            <Button type="submit" loading={isSubmitting}>
              {formatMessage({
                id: getTranslation(mode.kind === 'create' ? 'common.create' : 'common.save'),
                defaultMessage: mode.kind === 'create' ? 'Create' : 'Save',
              })}
            </Button>
          </Modal.Footer>
        </form>
      </Modal.Content>
    </Modal.Root>
  );
};

export { FolderFormDialog };
