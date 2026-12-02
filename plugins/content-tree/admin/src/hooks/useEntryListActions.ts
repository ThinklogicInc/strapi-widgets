import { useAPIErrorHandler, useNotification, useQueryParams } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import { useReorderContentTreeItemsMutation } from '../services/api';
import type { EntryRef, Pagination } from '../types';
import {
  beginDrag,
  type DropPosition,
  endDrag,
  getDrag,
  getDropPosition,
  reorderByDrop,
} from '../utils/dnd';
import { getTranslation } from '../utils/getTranslation';

/** Rows passed to the admin Table need an `id`; it is also the selection key. */
interface IdentifiedRow {
  id: string | number;
}

interface UseEntryListActionsOptions<Row extends IdentifiedRow> {
  folderId: number | null;
  rows: Row[];
  pagination?: Pagination;
  error?: unknown;
  toRef: (row: Row) => EntryRef;
  /** Rows can be dragged to folders (needs the move permission). */
  canMove?: boolean;
  /** The list shows the folder's manual order, so rows can also be reordered by dragging. */
  manualOrder?: boolean;
}

/**
 * What the mixed list and the single-type table share: error notifications, going back to the
 * last page when the current one became empty (for example after moving its last entry out),
 * moving an entry up or down within the page, row selection, and the entries the Move dialog is
 * open for (one row from its menu, or every selected row).
 */
export const useEntryListActions = <Row extends IdentifiedRow>({
  folderId,
  rows,
  pagination,
  error,
  toRef,
  canMove = false,
  manualOrder = false,
}: UseEntryListActionsOptions<Row>) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [, setQuery] = useQueryParams();
  const [reorderItems] = useReorderContentTreeItemsMutation();
  const [moveEntries, setMoveEntries] = React.useState<EntryRef[] | null>(null);
  const [selectedRows, setSelectedRows] = React.useState<Row[]>([]);
  const [rowDrop, setRowDrop] = React.useState<{ id: Row['id']; position: DropPosition } | null>(
    null
  );

  React.useEffect(() => {
    if (error) {
      toggleNotification({ type: 'danger', message: formatAPIError(error as any) });
    }
  }, [error, formatAPIError, toggleNotification]);

  React.useEffect(() => {
    if (pagination && pagination.pageCount > 0 && pagination.page > pagination.pageCount) {
      setQuery({ page: pagination.pageCount }, 'push', true);
    }
  }, [pagination, setQuery]);

  // Keep only selected rows that are still listed: another page, a search, or entries that were
  // moved away drop out of the selection.
  React.useEffect(() => {
    setSelectedRows((previous) => {
      const listed = new Set(rows.map((row) => row.id));
      const next = previous.filter((row) => listed.has(row.id));
      return next.length === previous.length ? previous : next;
    });
  }, [rows]);

  /** Swaps a row with its neighbour on the same page. The server keeps other positions as they are. */
  const reorder = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (folderId === null || target < 0 || target >= rows.length) {
      return;
    }
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    const result = await reorderItems({ folderId, entries: next.map(toRef) });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
    }
  };

  const reportError = (result: object) => {
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
    }
  };

  /** A drop on a row of this list that reorders the page, or null when it would not. */
  const getRowReorder = (event: React.DragEvent, target: Row) => {
    const payload = getDrag(event);
    if (!payload || payload.kind !== 'entries' || payload.fromFolderId !== folderId) {
      return null;
    }
    const position = getDropPosition(event);
    const next = reorderByDrop(
      rows.map((row) => row.id),
      payload.rowIds,
      target.id,
      position
    );
    return next ? { next, position } : null;
  };

  /**
   * Drag props for a row: it drags itself, or every selected row when it is selected; in a
   * folder's manual order it is also a drop target for reordering (before or after it).
   */
  const rowDragProps = (row: Row) => {
    if (!canMove) {
      return {};
    }
    const source = {
      draggable: true,
      onDragStart: (event: React.DragEvent) => {
        const dragged = selectedRows.some((selected) => selected.id === row.id)
          ? selectedRows
          : [row];
        beginDrag(
          event,
          {
            kind: 'entries',
            entries: dragged.map(toRef),
            fromFolderId: folderId,
            rowIds: dragged.map((item) => item.id),
          },
          formatMessage(
            { id: getTranslation('entry.drag.count'), defaultMessage: '{count} entries' },
            { count: dragged.length }
          )
        );
      },
      onDragEnd: () => {
        endDrag();
        setRowDrop(null);
      },
    };
    if (!manualOrder || folderId === null) {
      return source;
    }

    const handleOver = (event: React.DragEvent) => {
      if (!getDrag(event)) {
        return;
      }
      event.stopPropagation();
      const reorder = getRowReorder(event, row);
      if (!reorder) {
        setRowDrop((current) => (current?.id === row.id ? null : current));
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setRowDrop({ id: row.id, position: reorder.position });
    };

    return {
      ...source,
      'data-drop-position': rowDrop?.id === row.id ? rowDrop.position : undefined,
      onDragEnter: handleOver,
      onDragOver: handleOver,
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setRowDrop((current) => (current?.id === row.id ? null : current));
        }
      },
      onDrop: async (event: React.DragEvent) => {
        const reorder = getRowReorder(event, row);
        if (!getDrag(event)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        endDrag();
        setRowDrop(null);
        if (!reorder) {
          return;
        }
        const byId = new Map(rows.map((item) => [item.id, item]));
        reportError(
          await reorderItems({
            folderId,
            entries: reorder.next.map((id) => toRef(byId.get(id) as Row)),
          })
        );
      },
    };
  };

  return {
    reorder,
    rowDragProps,
    /** Moving across a page boundary would need the neighbour from another page, so it is not offered. */
    canMoveUp: (index: number) => index > 0,
    canMoveDown: (index: number) => index < rows.length - 1,
    selectedRows,
    onSelectedRowsChange: setSelectedRows as (rows: Row[]) => void,
    moveEntries,
    openMoveDialog: (row: Row) => setMoveEntries([toRef(row)]),
    openMoveDialogForSelection: () => setMoveEntries(selectedRows.map(toRef)),
    closeMoveDialog: () => setMoveEntries(null),
    /** After a successful move the selection has done its job. */
    onMoved: () => setSelectedRows([]),
  };
};
