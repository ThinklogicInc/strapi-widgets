import { Box } from '@strapi/design-system';
import { Pagination } from '@strapi/strapi/admin';

import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../constants';
import type { EntryRef, Pagination as PaginationInfo } from '../types';
import { MoveToFolderDialog } from './MoveToFolderDialog';

interface EntryListFooterProps {
  pagination?: PaginationInfo;
  folderId: number | null;
  /** Entries the Move dialog is open for; null closes it. */
  moveEntries: EntryRef[] | null;
  onCloseMove: () => void;
  onMoved: () => void;
}

/** Pagination and the Move dialog under an entry list. */
const EntryListFooter = ({
  pagination,
  folderId,
  moveEntries,
  onCloseMove,
  onMoved,
}: EntryListFooterProps) => (
  <>
    {pagination && pagination.total > 0 && (
      <Box paddingTop={4}>
        <Pagination.Root
          pageCount={pagination.pageCount}
          total={pagination.total}
          defaultPageSize={DEFAULT_PAGE_SIZE}
        >
          <Pagination.PageSize options={PAGE_SIZE_OPTIONS} />
          <Pagination.Links />
        </Pagination.Root>
      </Box>
    )}
    <MoveToFolderDialog
      open={moveEntries !== null}
      onOpenChange={(open) => {
        if (!open) {
          onCloseMove();
        }
      }}
      entries={moveEntries ?? []}
      currentFolderId={folderId}
      onMoved={onMoved}
    />
  </>
);

export { EntryListFooter };
