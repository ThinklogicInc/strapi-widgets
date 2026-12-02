import { Badge, Flex, Typography } from '@strapi/design-system';
import { SearchInput, Table, useQueryParams } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router-dom';

import { DocumentStatus } from '../adapters/contentManager';
import { DEFAULT_PAGE_SIZE } from '../constants';
import { useEntryListActions } from '../hooks/useEntryListActions';
import { useGetContentTreeFolderEntriesQuery } from '../services/api';
import type { MixedEntry } from '../types';
import { getTranslation } from '../utils/getTranslation';
import type { PageQuery } from '../utils/query';
import { getLocale } from '../utils/query';
import { editEntryRoute } from '../utils/routes';
import { EntryListFooter } from './EntryListFooter';
import { EntryRowActions } from './EntryRowActions';
import { RowDropStyles } from './RowDropStyles';
import { SelectionMoveButton } from './SelectionMoveButton';

/* The admin's Table row and cell types omit `children` in some 5.x releases; the components accept them. */
const TableRow = Table.Row as React.ComponentType<any>;
const TableCell = Table.Cell as React.ComponentType<any>;

interface MixedEntriesTableProps {
  folderId: number | null;
  canMove: boolean;
}

type MixedRow = MixedEntry & { id: string };

const toRef = (entry: MixedEntry) => ({
  contentType: entry.contentType,
  documentId: entry.documentId,
});

/**
 * The default folder view: every entry in the folder, whatever its content type, in one list with
 * the same columns. Folders keep their manual order; the root shows the most recently edited first.
 */
const MixedEntriesTable = ({ folderId, canMove }: MixedEntriesTableProps) => {
  const { formatMessage, formatDate } = useIntl();
  const navigate = useNavigate();
  const [{ query }] = useQueryParams<PageQuery>();
  const locale = getLocale(query);
  const search = typeof query._q === 'string' && query._q ? query._q : undefined;

  const params = React.useMemo(
    () => ({
      page: query.page ?? 1,
      pageSize: query.pageSize ?? DEFAULT_PAGE_SIZE,
      ...(search ? { _q: search } : {}),
      ...(locale ? { locale } : {}),
    }),
    [query.page, query.pageSize, search, locale]
  );

  const { data, isLoading, isFetching, error } = useGetContentTreeFolderEntriesQuery({
    folderId,
    params,
  });
  // The admin Table selects rows by `id`; an entry is identified by its type and document id.
  const rows = React.useMemo<MixedRow[]>(
    () =>
      (data?.results ?? []).map((entry) => ({
        ...entry,
        id: `${entry.contentType}:${entry.documentId}`,
      })),
    [data]
  );
  const pagination = data?.pagination;
  const manualOrder = folderId !== null && !search;
  const actions = useEntryListActions({
    folderId,
    rows,
    pagination,
    error,
    toRef,
    canMove,
    manualOrder,
  });

  const headers = [
    {
      name: 'name',
      label: formatMessage({ id: getTranslation('mixed.name'), defaultMessage: 'Name' }),
    },
    {
      name: 'typeName',
      label: formatMessage({ id: getTranslation('mixed.type'), defaultMessage: 'Type' }),
    },
    {
      name: 'status',
      label: formatMessage({ id: getTranslation('mixed.status'), defaultMessage: 'Status' }),
    },
    {
      name: 'updatedBy',
      label: formatMessage({
        id: getTranslation('mixed.updatedBy'),
        defaultMessage: 'Last edited by',
      }),
    },
    {
      name: 'updatedAt',
      label: formatMessage({
        id: getTranslation('mixed.updatedAt'),
        defaultMessage: 'Last edited',
      }),
    },
  ];

  return (
    <RowDropStyles>
      <Table.Root
        rows={rows}
        headers={headers as any}
        isLoading={isLoading || isFetching}
        selectedRows={actions.selectedRows}
        onSelectedRowsChange={actions.onSelectedRowsChange}
      >
        <Flex gap={2} alignItems="center" wrap="wrap" paddingBottom={4}>
          <SearchInput
            label={formatMessage({
              id: getTranslation('entry.search'),
              defaultMessage: 'Search entries',
            })}
            placeholder={formatMessage({
              id: getTranslation('entry.search.placeholder'),
              defaultMessage: 'Search',
            })}
            trackedEvent={null}
          />
          {pagination && (
            <Typography variant="pi" textColor="neutral600">
              {formatMessage(
                { id: getTranslation('entry.sectionCount'), defaultMessage: '{count} entries' },
                { count: pagination.total }
              )}
            </Typography>
          )}
          {canMove && <SelectionMoveButton onClick={actions.openMoveDialogForSelection} />}
        </Flex>

        <Table.Content>
          <Table.Head>
            {canMove && <Table.HeaderCheckboxCell />}
            {headers.map((header) => (
              <Table.HeaderCell
                key={header.name}
                name={header.name}
                label={header.label}
                sortable={false}
              />
            ))}
            <Table.HeaderCell
              name="__actions"
              label={formatMessage({
                id: getTranslation('entry.actions'),
                defaultMessage: 'Entry actions',
              })}
              sortable={false}
            />
          </Table.Head>
          <Table.Body>
            <Table.Loading />
            <Table.Empty />
            {rows.map((entry: MixedRow, index: number) => (
              <TableRow
                {...actions.rowDragProps(entry)}
                key={entry.id}
                cursor="pointer"
                onClick={() =>
                  navigate(editEntryRoute(entry.contentType, entry.documentId, locale))
                }
              >
                {canMove && <Table.CheckboxCell id={entry.id} />}
                <TableCell>
                  <Typography
                    textColor="neutral800"
                    fontWeight="semiBold"
                    ellipsis
                    maxWidth="36rem"
                  >
                    {entry.name || entry.documentId}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Badge>{entry.typeName}</Badge>
                </TableCell>
                <TableCell>
                  {entry.status ? (
                    <DocumentStatus status={entry.status} maxWidth="min-content" />
                  ) : (
                    <Typography textColor="neutral600">-</Typography>
                  )}
                </TableCell>
                <TableCell>
                  <Typography textColor="neutral800">{entry.updatedBy ?? '-'}</Typography>
                </TableCell>
                <TableCell>
                  <Typography textColor="neutral800">
                    {entry.updatedAt
                      ? formatDate(entry.updatedAt, { dateStyle: 'medium', timeStyle: 'short' })
                      : '-'}
                  </Typography>
                </TableCell>
                <TableCell onClick={(event: React.MouseEvent) => event.stopPropagation()}>
                  <Flex justifyContent="flex-end">
                    <EntryRowActions
                      contentType={entry.contentType}
                      documentId={entry.documentId}
                      locale={locale}
                      canMove={canMove}
                      canReorder={manualOrder}
                      canMoveUp={actions.canMoveUp(index)}
                      canMoveDown={actions.canMoveDown(index)}
                      onMove={() => actions.openMoveDialog(entry)}
                      onReorder={(direction) => actions.reorder(index, direction)}
                    />
                  </Flex>
                </TableCell>
              </TableRow>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.Root>

      <EntryListFooter
        pagination={pagination}
        folderId={folderId}
        moveEntries={actions.moveEntries}
        onCloseMove={actions.closeMoveDialog}
        onMoved={actions.onMoved}
      />
    </RowDropStyles>
  );
};

export { MixedEntriesTable };
