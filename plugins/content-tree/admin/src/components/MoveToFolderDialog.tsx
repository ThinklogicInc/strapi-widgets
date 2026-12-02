import { Box, Button, Flex, Loader, Modal, Typography } from '@strapi/design-system';
import { useAPIErrorHandler, useNotification } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import { useExpandedFolders } from '../hooks/useExpandedFolders';
import { useGetContentTreeFoldersQuery, useMoveContentTreeItemsMutation } from '../services/api';
import type { EntryRef } from '../types';
import { getTranslation } from '../utils/getTranslation';
import { getAncestorIds } from '../utils/tree';
import { FolderTree } from './FolderTree';

interface MoveToFolderFormProps {
  entries: EntryRef[];
  /**
   * The folder the entries are in now, if all of them share one; null means the root. Leave it
   * out when that is unknown (bulk action): nothing is preselected then.
   */
  currentFolderId?: number | null;
  onCancel: () => void;
  onMoved?: (targetFolderId: number | null) => void;
}

/**
 * Folder picker with confirm and cancel buttons. Renders a modal body and footer so it can
 * live inside the plugin's own dialog or inside a Content Manager bulk-action modal.
 */
const MoveToFolderForm = ({
  entries,
  currentFolderId,
  onCancel,
  onMoved,
}: MoveToFolderFormProps) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const { data: tree = [], isLoading } = useGetContentTreeFoldersQuery();
  const [moveItems, { isLoading: isMoving }] = useMoveContentTreeItemsMutation();
  const { expanded, toggle, expandMany } = useExpandedFolders();
  // undefined: nothing picked yet; null: the root.
  const [selectedId, setSelectedId] = React.useState<number | null | undefined>(currentFolderId);

  // Expand down to the current folder (and the folder itself, so its subfolders are offered)
  // once when the tree is available; afterwards the user's collapsing is respected.
  const revealed = React.useRef(false);
  React.useEffect(() => {
    if (!revealed.current && tree.length > 0 && currentFolderId) {
      revealed.current = true;
      expandMany([...getAncestorIds(tree, currentFolderId), currentFolderId]);
    }
  }, [tree, currentFolderId, expandMany]);

  const canConfirm = selectedId !== undefined && selectedId !== currentFolderId;

  const handleConfirm = async () => {
    if (selectedId === undefined) {
      return;
    }
    const result = await moveItems({ entries, targetFolderId: selectedId });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message: formatMessage(
        { id: getTranslation('entry.moved'), defaultMessage: 'Entries moved' },
        { count: entries.length }
      ),
    });
    onMoved?.(selectedId);
  };

  return (
    <>
      <Modal.Body>
        <Typography variant="pi" textColor="neutral600" tag="p" paddingBottom={4}>
          {formatMessage(
            {
              id: getTranslation('move.description'),
              defaultMessage: 'Choose a folder for the selected entries.',
            },
            { count: entries.length }
          )}
        </Typography>
        {isLoading ? (
          <Flex justifyContent="center" padding={6}>
            <Loader small>
              {formatMessage({ id: getTranslation('common.loading'), defaultMessage: 'Loading' })}
            </Loader>
          </Flex>
        ) : (
          <Box
            background="neutral0"
            borderColor="neutral200"
            hasRadius
            padding={2}
            maxHeight="40rem"
            overflow="auto"
          >
            <FolderTree
              nodes={tree}
              selectedId={selectedId}
              expanded={expanded}
              onToggle={toggle}
              onSelect={setSelectedId}
              showCounts
              ariaLabel={formatMessage({
                id: getTranslation('move.title'),
                defaultMessage: 'Move to folder',
              })}
            />
          </Box>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="tertiary" onClick={onCancel}>
          {formatMessage({ id: getTranslation('move.cancel'), defaultMessage: 'Cancel' })}
        </Button>
        <Button onClick={handleConfirm} disabled={!canConfirm || isLoading} loading={isMoving}>
          {formatMessage({ id: getTranslation('move.confirm'), defaultMessage: 'Move' })}
        </Button>
      </Modal.Footer>
    </>
  );
};

interface MoveToFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entries: EntryRef[];
  currentFolderId?: number | null;
  onMoved?: (targetFolderId: number | null) => void;
}

const MoveToFolderDialog = ({
  open,
  onOpenChange,
  entries,
  currentFolderId,
  onMoved,
}: MoveToFolderDialogProps) => {
  const { formatMessage } = useIntl();

  return (
    <Modal.Root open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>
            {formatMessage({ id: getTranslation('move.title'), defaultMessage: 'Move to folder' })}
          </Modal.Title>
        </Modal.Header>
        {open && (
          <MoveToFolderForm
            entries={entries}
            currentFolderId={currentFolderId}
            onCancel={() => onOpenChange(false)}
            onMoved={(target) => {
              onOpenChange(false);
              onMoved?.(target);
            }}
          />
        )}
      </Modal.Content>
    </Modal.Root>
  );
};

export { MoveToFolderDialog, MoveToFolderForm };
