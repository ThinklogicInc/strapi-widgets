import { styled } from 'styled-components';

/**
 * Wraps an entry table to draw the reorder drop line: rows mark themselves with
 * `data-drop-position` while a dragged row hovers them. The line is drawn on the cells because
 * table rows do not render box shadows in every browser.
 */
const RowDropStyles = styled.div`
  tr[draggable='true'] {
    cursor: grab;
  }

  tr[data-drop-position='before'] > td {
    box-shadow: inset 0 2px 0 0 ${({ theme }) => theme.colors.primary600};
  }

  tr[data-drop-position='after'] > td {
    box-shadow: inset 0 -2px 0 0 ${({ theme }) => theme.colors.primary600};
  }
`;

export { RowDropStyles };
