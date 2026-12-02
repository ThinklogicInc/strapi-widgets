import type { EntryRef, FolderNode } from '../types';
import { type FolderMoveBlock, findNode, getFolderMoveBlock } from './tree';

/**
 * Drag and drop uses the browser's native API rather than react-dnd: the admin already mounts
 * react-dnd (with its HTML5 backend listening on `window`), and importing it from the plugin could
 * load a second copy. Two rules keep the two apart:
 * - our handlers stop propagation, so react-dnd's window listeners never see our drags (its
 *   `dragstart` listener would otherwise cancel any drag it does not own);
 * - our drags carry only `DRAG_MIME`, never text or URL data, so react-dnd's capture listeners do
 *   not mistake them for a native item they should track.
 */
export const DRAG_MIME = 'application/x-strapi-content-tree';

export type DragPayload =
  | {
      kind: 'entries';
      entries: EntryRef[];
      fromFolderId: number | null;
      rowIds: Array<string | number>;
    }
  | { kind: 'folder'; folderId: number };

let current: DragPayload | null = null;

/** Starts a drag from a row or folder. Call from an `onDragStart` handler. */
export const beginDrag = (event: React.DragEvent, payload: DragPayload, label?: string) => {
  event.stopPropagation();
  current = payload;
  const { dataTransfer } = event;
  // Links (subfolder cards) put their URL in the drag data; drop it, see above.
  dataTransfer.clearData();
  dataTransfer.setData(DRAG_MIME, payload.kind);
  dataTransfer.effectAllowed = 'move';
  if (label) {
    setDragLabel(dataTransfer, label);
  }
};

export const endDrag = () => {
  current = null;
};

/** The payload of the drag in progress, when it is one of ours. */
export const getDrag = (event: React.DragEvent): DragPayload | null =>
  current && Array.from(event.dataTransfer.types).includes(DRAG_MIME) ? current : null;

/** A small "3 entries" chip as drag image instead of a screenshot of the row. */
const setDragLabel = (dataTransfer: DataTransfer, label: string) => {
  if (typeof document === 'undefined' || !dataTransfer.setDragImage) {
    return;
  }
  const chip = document.createElement('div');
  chip.textContent = label;
  Object.assign(chip.style, {
    position: 'fixed',
    top: '-1000px',
    left: '-1000px',
    padding: '6px 12px',
    borderRadius: '4px',
    background: '#4945ff',
    color: '#ffffff',
    font: '600 13px sans-serif',
    whiteSpace: 'nowrap',
  });
  document.body.appendChild(chip);
  dataTransfer.setDragImage(chip, -12, -12);
  setTimeout(() => chip.remove(), 0);
};

export type DropBlock = FolderMoveBlock | 'missing';

/**
 * Whether a drag may be dropped on a folder (null is the root). Entries cannot be dropped where
 * they already are; folders follow the same rules as the Move folder dialog.
 */
export const getDropBlock = (
  payload: DragPayload,
  targetId: number | null,
  tree: FolderNode[],
  maxDepth: number
): DropBlock | null => {
  if (payload.kind === 'entries') {
    return targetId === payload.fromFolderId ? 'current' : null;
  }
  const folder = findNode(tree, payload.folderId);
  return folder ? getFolderMoveBlock(tree, folder, targetId, maxDepth) : 'missing';
};

export type DropPosition = 'before' | 'after';

/** Before or after a row, from where the pointer is within it. */
export const getDropPosition = (event: React.DragEvent): DropPosition => {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
};

/**
 * The page order after dropping `dragged` rows before or after `target`, keeping the dragged rows
 * in their current relative order. Null when the drop changes nothing or targets a dragged row.
 */
export const reorderByDrop = <Id>(
  order: Id[],
  dragged: Id[],
  target: Id,
  position: DropPosition
): Id[] | null => {
  if (dragged.includes(target) || dragged.some((id) => !order.includes(id))) {
    return null;
  }
  const moving = order.filter((id) => dragged.includes(id));
  const rest = order.filter((id) => !dragged.includes(id));
  const at = rest.indexOf(target) + (position === 'after' ? 1 : 0);
  const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  return next.every((id, index) => id === order[index]) ? null : next;
};
