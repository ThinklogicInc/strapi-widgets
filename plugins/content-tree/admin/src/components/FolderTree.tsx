import { Box, Flex, Typography } from '@strapi/design-system';
import { ChevronDown, ChevronRight, Folder, House } from '@strapi/icons';
import * as React from 'react';
import { useIntl } from 'react-intl';
import { styled } from 'styled-components';
import type { FolderNode } from '../types';
import { getTranslation } from '../utils/getTranslation';
import { listVisibleRows } from '../utils/tree';

export interface FolderTreeProps {
  nodes: FolderNode[];
  /** The selected folder; null selects the root, undefined selects nothing. */
  selectedId: number | null | undefined;
  expanded: Set<number>;
  onToggle: (id: number) => void;
  onSelect: (id: number | null) => void;
  showCounts?: boolean;
  ariaLabel: string;
  /**
   * Rows that cannot be selected (null is the root). They stay focusable and expandable, as the
   * WAI-ARIA tree pattern recommends, so their subfolders can still be reached.
   */
  isDisabled?: (id: number | null) => boolean;
  /** Extra props per row (null is the root), such as drag and drop handlers. */
  getRowProps?: (id: number | null) => React.HTMLAttributes<HTMLDivElement> & {
    draggable?: boolean;
  };
  /** The row highlighted as a drop target (null is the root, undefined is none). */
  dropTargetId?: number | null;
  /**
   * Row scrolled into view once it is rendered (null is the root). Defaults to the selected
   * folder; a picker with nothing selected can name the folder it is about instead.
   */
  scrollToId?: number | null;
}

/** Key of a row for focus handling: the root row is 'root', folders use their id. */
type RowKey = 'root' | number;

/**
 * Indent per level. The sidebar column is 23.2rem wide, so a branch at the depth ceiling (20)
 * is wider than the column whatever the step; the tree then scrolls sideways (its container
 * sets `overflow: auto`) and the selected row is scrolled into view.
 */
const INDENT_REM = 1.2;
/** Longest label before it is cut with an ellipsis, so one long name cannot widen the tree. */
const LABEL_MAX_WIDTH = '24rem';

const Row = styled(Flex)<{ $selected: boolean; $disabled: boolean; $dropTarget: boolean }>`
  cursor: ${({ $disabled }) => ($disabled ? 'not-allowed' : 'pointer')};
  ${({ theme, $dropTarget }) =>
    $dropTarget
      ? `box-shadow: inset 0 0 0 2px ${theme.colors.primary600}; background: ${theme.colors.primary100};`
      : ''}
  border-radius: ${({ theme }) => theme.borderRadius};
  background: ${({ theme, $selected }) => ($selected ? theme.colors.primary100 : 'transparent')};
  outline: none;

  &:hover {
    background: ${({ theme, $selected, $disabled }) =>
      $selected ? theme.colors.primary100 : $disabled ? 'transparent' : theme.colors.neutral100};
  }

  &:focus-visible {
    box-shadow: ${({ theme }) => theme.colors.primary600} 0 0 0 2px;
  }
`;

const ToggleButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border: none;
  background: transparent;
  color: ${({ theme }) => theme.colors.neutral500};
  cursor: pointer;
  border-radius: ${({ theme }) => theme.borderRadius};

  &:hover {
    color: ${({ theme }) => theme.colors.neutral800};
  }
`;

/**
 * Folder tree following the WAI-ARIA tree pattern: one tab stop (roving tabindex), Up/Down move
 * between visible rows, Home/End jump to the first/last row, Right expands or enters a folder,
 * Left collapses or goes to the parent, Enter/Space select. Rows are a flat list of treeitems
 * with aria-level, aria-setsize and aria-posinset.
 */
const FolderTree = ({
  nodes,
  selectedId,
  expanded,
  onToggle,
  onSelect,
  showCounts,
  ariaLabel,
  isDisabled,
  getRowProps,
  dropTargetId,
  scrollToId,
}: FolderTreeProps) => {
  const { formatMessage } = useIntl();
  const rows = React.useMemo(() => listVisibleRows(nodes, expanded), [nodes, expanded]);
  const keys: RowKey[] = React.useMemo(() => ['root', ...rows.map((row) => row.node.id)], [rows]);
  const selectedKey: RowKey | undefined =
    selectedId === undefined ? undefined : (selectedId ?? 'root');

  const [focusKey, setFocusKey] = React.useState<RowKey>(selectedKey ?? 'root');
  const rowRefs = React.useRef(new Map<RowKey, HTMLDivElement>());

  // Keep the tab stop on a visible row: follow the selection, or fall back to the root.
  React.useEffect(() => {
    setFocusKey(selectedKey !== undefined && keys.includes(selectedKey) ? selectedKey : 'root');
  }, [selectedKey, keys]);

  const tabStop: RowKey = keys.includes(focusKey) ? focusKey : 'root';

  // Bring the selected (or requested) row into view once per selection, as soon as its ancestors
  // are expanded and it is rendered. The label is the scroll target rather than the row: rows span
  // the full tree width, so a deep row counts as visible even when its label is clipped sideways.
  // Scrolling once keeps later expanding and collapsing from jumping back to it.
  const scrollToKey: RowKey | undefined =
    scrollToId === undefined ? selectedKey : (scrollToId ?? 'root');
  const scrolledTo = React.useRef<RowKey | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rows` re-runs the effect once the target row has rendered (its ref only exists then).
  React.useEffect(() => {
    if (scrollToKey === undefined || scrolledTo.current === scrollToKey) {
      return;
    }
    const row = rowRefs.current.get(scrollToKey);
    if (!row) {
      return;
    }
    scrolledTo.current = scrollToKey;
    const target = row.querySelector<HTMLElement>('[data-tree-label]') ?? row;
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [scrollToKey, rows]);

  const select = (key: RowKey) => {
    const id = key === 'root' ? null : key;
    if (!isDisabled?.(id)) {
      onSelect(id);
    }
  };

  const moveFocus = (key: RowKey) => {
    setFocusKey(key);
    rowRefs.current.get(key)?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent, key: RowKey) => {
    const index = keys.indexOf(key);
    const row = key === 'root' ? undefined : rows.find((candidate) => candidate.node.id === key);
    const hasChildren = Boolean(row && row.node.children.length > 0);
    const isExpanded = Boolean(row && expanded.has(row.node.id));

    const handled = (() => {
      switch (event.key) {
        case 'ArrowDown':
          if (index < keys.length - 1) moveFocus(keys[index + 1]);
          return true;
        case 'ArrowUp':
          if (index > 0) moveFocus(keys[index - 1]);
          return true;
        case 'Home':
          moveFocus(keys[0]);
          return true;
        case 'End':
          moveFocus(keys[keys.length - 1]);
          return true;
        case 'ArrowRight':
          if (row && hasChildren && !isExpanded) onToggle(row.node.id);
          else if (row && hasChildren) moveFocus(row.node.children[0].id);
          return true;
        case 'ArrowLeft':
          if (row && hasChildren && isExpanded) onToggle(row.node.id);
          else if (row) moveFocus(row.parentId ?? 'root');
          return true;
        case 'Enter':
        case ' ':
          select(key);
          return true;
        default:
          return false;
      }
    })();

    if (handled) {
      event.preventDefault();
    }
  };

  const renderRow = ({
    key,
    label,
    icon,
    level,
    setSize,
    posInSet,
    count,
    node,
  }: {
    key: RowKey;
    label: string;
    icon: React.ReactNode;
    level: number;
    setSize?: number;
    posInSet?: number;
    count?: number;
    node?: FolderNode;
  }) => {
    const selected = key === selectedKey;
    const id = key === 'root' ? null : key;
    const disabled = Boolean(isDisabled?.(id));
    const isDropTarget = dropTargetId !== undefined && dropTargetId === id;
    const hasChildren = Boolean(node && node.children.length > 0);
    const isExpanded = Boolean(node && expanded.has(node.id));

    return (
      <Row
        {...getRowProps?.(id)}
        key={key}
        ref={(element: HTMLDivElement | null) => {
          if (element) rowRefs.current.set(key, element);
          else rowRefs.current.delete(key);
        }}
        role="treeitem"
        tabIndex={key === tabStop ? 0 : -1}
        aria-level={level}
        aria-setsize={setSize}
        aria-posinset={posInSet}
        aria-selected={selected}
        aria-disabled={disabled || undefined}
        aria-expanded={hasChildren ? isExpanded : undefined}
        $selected={selected}
        $disabled={disabled}
        $dropTarget={isDropTarget}
        alignItems="center"
        gap={1}
        paddingTop={1}
        paddingBottom={1}
        paddingRight={2}
        style={{ paddingLeft: `${(level - 1) * INDENT_REM + 0.4}rem` }}
        onClick={() => {
          setFocusKey(key);
          select(key);
        }}
        onKeyDown={(event: React.KeyboardEvent) => handleKeyDown(event, key)}
      >
        {hasChildren && node ? (
          <ToggleButton
            type="button"
            tabIndex={-1}
            aria-label={formatMessage(
              { id: getTranslation(isExpanded ? 'tree.collapse' : 'tree.expand') },
              { name: label }
            )}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(node.id);
            }}
          >
            {isExpanded ? <ChevronDown width="1.2rem" /> : <ChevronRight width="1.2rem" />}
          </ToggleButton>
        ) : (
          <Box width="2rem" shrink={0} />
        )}
        <Flex alignItems="center" gap={2} flex={1} minWidth={0} data-tree-label="">
          <Box
            shrink={0}
            display="inline-flex"
            color={selected ? 'primary600' : disabled ? 'neutral300' : 'neutral500'}
          >
            {icon}
          </Box>
          <Typography
            ellipsis
            fontWeight={selected ? 'bold' : 'regular'}
            textColor={selected ? 'primary700' : disabled ? 'neutral400' : 'neutral800'}
            style={{ maxWidth: LABEL_MAX_WIDTH }}
            title={label}
          >
            {label}
          </Typography>
        </Flex>
        {count !== undefined && (
          <Typography variant="pi" textColor="neutral500" style={{ flexShrink: 0 }}>
            {count}
          </Typography>
        )}
      </Row>
    );
  };

  return (
    // `max-content` lets deep rows extend past a narrow container (which scrolls) while shorter
    // rows still stretch to the same width, so selection and drop highlights stay full-width.
    <Box role="tree" aria-label={ariaLabel} width="max-content" minWidth="100%">
      {renderRow({
        key: 'root',
        label: formatMessage({ id: getTranslation('root.label'), defaultMessage: 'Root' }),
        icon: <House width="1.4rem" />,
        level: 1,
      })}
      {rows.length === 0 ? (
        <Box paddingLeft={3} paddingTop={2}>
          <Typography variant="pi" textColor="neutral500">
            {formatMessage({ id: getTranslation('tree.empty'), defaultMessage: 'No folders yet' })}
          </Typography>
        </Box>
      ) : (
        rows.map((row) =>
          renderRow({
            key: row.node.id,
            label: row.node.name,
            icon: <Folder width="1.4rem" />,
            // The root row sits at level 1 and folders are visually indented under it.
            level: row.level + 1,
            setSize: row.setSize,
            posInSet: row.posInSet,
            count: showCounts ? row.node.itemCount : undefined,
            node: row.node,
          })
        )
      )}
    </Box>
  );
};

export { FolderTree };
