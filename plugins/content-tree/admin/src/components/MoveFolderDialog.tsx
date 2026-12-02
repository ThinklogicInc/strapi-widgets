import { Box, Button, Flex, Loader, Modal, Typography } from '@strapi/design-system';
import { useAPIErrorHandler, useNotification } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import { useExpandedFolders } from '../hooks/useExpandedFolders';
import { useGetContentTreeFoldersQuery, useUpdateContentTreeFolderMutation } from '../services/api';
import { getTranslation } from '../utils/getTranslation';
import { findNode, getAncestorIds, getFolderMoveBlock } from '../utils/tree';

import { FolderTree } from './FolderTree';

interface MoveFolderFormProps {
  folderId: number;
  maxDepth: number;
  onCancel: () => void;
  onMoved: (targetId: number | null) => void;
}

/** Folder picker for moving a folder, with its subfolders and entries, under another parent. */
const MoveFolderForm = ({ folderId, maxDepth, onCancel, onMoved }: MoveFolderFormProps) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const { data: tree = [], isLoading } = useGetContentTreeFoldersQuery();
  const [updateFolder, { isLoading: isMoving }] = useUpdateContentTreeFolderMutation();
  const { expanded, toggle, expandMany } = useExpandedFolders();
  // undefined: nothing picked yet; null: the root.
  const [selectedId, setSelectedId] = React.useState<number | null | undefined>(undefined);

  const folder = findNode(tree, folderId);

  // Show where the folder is now, once, when the tree is available.
  const revealed = React.useRef(false);
  React.useEffect(() => {
    if (!revealed.current && tree.length > 0) {
      revealed.current = true;
      expandMany(getAncestorIds(tree, folderId));
    }
  }, [tree, folderId, expandMany]);

  const isDisabled = React.useCallback(
    (id: number | null) => !folder || getFolderMoveBlock(tree, folder, id, maxDepth) !== null,
    [tree, folder, maxDepth]
  );

  const handleConfirm = async () => {
    if (selectedId === undefined || !folder) {
      return;
    }
    const result = await updateFolder({ id: folder.id, parentId: selectedId });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message: formatMessage({
        id: getTranslation('folder.moved'),
        defaultMessage: 'Folder moved',
      }),
    });
    onMoved(selectedId);
  };

  return (
    <>
      <Modal.Body>
        <Flex direction="column" alignItems="stretch" gap={2} paddingBottom={4}>
          <Typography variant="pi" textColor="neutral600" tag="p">
            {formatMessage(
              {
                id: getTranslation('folder.move.description'),
                defaultMessage:
                  'Choose where to move "{name}". Its subfolders and entries move with it.',
              },
              { name: folder?.name ?? '' }
            )}
          </Typography>
          <Typography variant="pi" textColor="neutral500" tag="p">
            {formatMessage(
              {
                id: getTranslation('folder.move.unavailable'),
                defaultMessage:
                  'Greyed-out folders are the folder itself, its subfolders, or places that would nest it deeper than {maxDepth} levels.',
              },
              { maxDepth }
            )}
          </Typography>
        </Flex>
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
              isDisabled={isDisabled}
              // Nothing is selected yet; start the view at the folder being moved.
              scrollToId={folderId}
              ariaLabel={formatMessage({
                id: getTranslation('folder.move.title'),
                defaultMessage: 'Move folder',
              })}
            />
          </Box>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="tertiary" onClick={onCancel}>
          {formatMessage({ id: getTranslation('move.cancel'), defaultMessage: 'Cancel' })}
        </Button>
        <Button
          onClick={handleConfirm}
          disabled={selectedId === undefined || !folder || isLoading}
          loading={isMoving}
        >
          {formatMessage({ id: getTranslation('move.confirm'), defaultMessage: 'Move' })}
        </Button>
      </Modal.Footer>
    </>
  );
};

interface MoveFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folderId: number | null;
  maxDepth: number;
  onMoved: (targetId: number | null) => void;
}

const MoveFolderDialog = ({
  open,
  onOpenChange,
  folderId,
  maxDepth,
  onMoved,
}: MoveFolderDialogProps) => {
  const { formatMessage } = useIntl();

  return (
    <Modal.Root open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>
            {formatMessage({
              id: getTranslation('folder.move.title'),
              defaultMessage: 'Move folder',
            })}
          </Modal.Title>
        </Modal.Header>
        {open && folderId !== null && (
          <MoveFolderForm
            folderId={folderId}
            maxDepth={maxDepth}
            onCancel={() => onOpenChange(false)}
            onMoved={(target) => {
              onOpenChange(false);
              onMoved(target);
            }}
          />
        )}
      </Modal.Content>
    </Modal.Root>
  );
};

export { MoveFolderDialog };
