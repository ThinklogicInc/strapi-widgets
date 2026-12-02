import { useAPIErrorHandler, useNotification } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import {
  useMoveContentTreeItemsMutation,
  useUpdateContentTreeFolderMutation,
} from '../services/api';
import type { FolderNode } from '../types';
import { type DragPayload, endDrag, getDrag, getDropBlock } from '../utils/dnd';
import { getTranslation } from '../utils/getTranslation';

interface UseFolderDropOptions {
  tree: FolderNode[];
  maxDepth: number;
  canMoveItems: boolean;
  canManageFolders: boolean;
  /** After a folder was dropped into another one (to reveal it there). */
  onFolderMoved?: (targetId: number | null) => void;
}

/**
 * Makes folders (tree rows, the root, subfolder cards) accept dragged entries and folders.
 * `dropProps(id)` goes on the element; `overId` is the folder currently highlighted
 * (undefined: none, null: the root).
 */
export const useFolderDrop = ({
  tree,
  maxDepth,
  canMoveItems,
  canManageFolders,
  onFolderMoved,
}: UseFolderDropOptions) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [moveItems] = useMoveContentTreeItemsMutation();
  const [updateFolder] = useUpdateContentTreeFolderMutation();
  const [overId, setOverId] = React.useState<number | null | undefined>(undefined);

  const accepts = React.useCallback(
    (payload: DragPayload, targetId: number | null) =>
      (payload.kind === 'entries' ? canMoveItems : canManageFolders) &&
      getDropBlock(payload, targetId, tree, maxDepth) === null,
    [canMoveItems, canManageFolders, tree, maxDepth]
  );

  const drop = async (payload: DragPayload, targetId: number | null) => {
    const result =
      payload.kind === 'entries'
        ? await moveItems({ entries: payload.entries, targetFolderId: targetId })
        : await updateFolder({ id: payload.folderId, parentId: targetId });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message:
        payload.kind === 'entries'
          ? formatMessage(
              { id: getTranslation('entry.moved'), defaultMessage: 'Entries moved' },
              { count: payload.entries.length }
            )
          : formatMessage({ id: getTranslation('folder.moved'), defaultMessage: 'Folder moved' }),
    });
    if (payload.kind === 'folder') {
      onFolderMoved?.(targetId);
    }
  };

  const dropProps = (targetId: number | null) => {
    // Not preventing default on dragover is how a drop is refused; propagation is stopped either
    // way so react-dnd's window listener does not override the drop effect (see utils/dnd.ts).
    const handleOver = (event: React.DragEvent) => {
      const payload = getDrag(event);
      if (!payload) {
        return;
      }
      event.stopPropagation();
      if (!accepts(payload, targetId)) {
        setOverId((current) => (current === targetId ? undefined : current));
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setOverId(targetId);
    };

    return {
      onDragEnter: handleOver,
      onDragOver: handleOver,
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOverId((current) => (current === targetId ? undefined : current));
        }
      },
      onDrop: (event: React.DragEvent) => {
        const payload = getDrag(event);
        if (!payload) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        setOverId(undefined);
        endDrag();
        if (accepts(payload, targetId)) {
          void drop(payload, targetId);
        }
      },
    };
  };

  /** Clears the highlight when a drag ends anywhere (dropped elsewhere or cancelled). */
  React.useEffect(() => {
    const clear = () => setOverId(undefined);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, []);

  return { overId, dropProps };
};
