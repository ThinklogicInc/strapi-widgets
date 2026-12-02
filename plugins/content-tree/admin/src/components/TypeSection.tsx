import { Box, Flex, Typography } from '@strapi/design-system';
import { SearchInput, Table, useQueryParams } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router-dom';

import { DocumentStatus, useContentTypeSchema, useListLayout } from '../adapters/contentManager';
import { useEntryListActions } from '../hooks/useEntryListActions';
import { useGetContentTreeFolderItemsQuery } from '../services/api';
import type { EntryRow, SummaryContentType } from '../types';
import { getTranslation } from '../utils/getTranslation';
import type { PageQuery } from '../utils/query';
import { buildFullQuery, defaultSortFor, getLocale } from '../utils/query';
import { editEntryRoute } from '../utils/routes';
import { CellContent } from './CellContent';
import { EntryFilters } from './EntryFilters';
import { EntryListFooter } from './EntryListFooter';
import { EntryRowActions } from './EntryRowActions';
import { RowDropStyles } from './RowDropStyles';
import { SelectionMoveButton } from './SelectionMoveButton';

/* The admin's Table row and cell types omit `children` in some 5.x releases; the components accept them. */
const TableRow = Table.Row as React.ComponentType<any>;
const TableCell = Table.Cell as React.ComponentType<any>;

interface TypeSectionProps {
  folderId: number | null;
  type: SummaryContentType;
  canMove: boolean;
}

interface Header {
  name: string;
  label: string;
  sortable?: boolean;
  attribute: { type: string; [key: string]: any };
  mainField?: { name: string; type: string };
  cellFormatter?: (row: any, header: any) => React.ReactNode;
}

const getDisplayName = (user: any): string => {
  if (!user) {
    return '-';
  }
  const name = [user.firstname, user.lastname].filter(Boolean).join(' ');
  return name || user.username || user.email || '-';
};

/**
 * Single-type view of a folder: the type's own Content Manager columns, search box, filter
 * popover, column sorting and pagination.
 */
const TypeSection = ({ folderId, type, canMove }: TypeSectionProps) => {
  const { uid } = type;
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const [{ query }] = useQueryParams<PageQuery>();
  const locale = getLocale(query);

  const { list, isLoading: isLoadingLayout } = useListLayout(uid);
  const { schema } = useContentTypeSchema(uid);

  const defaultSort = defaultSortFor(list?.settings ?? {});
  const params = React.useMemo(() => buildFullQuery(query, defaultSort), [query, defaultSort]);

  const { data, isLoading, isFetching, error } = useGetContentTreeFolderItemsQuery(
    { folderId, type: uid, params },
    { skip: isLoadingLayout }
  );

  const results = React.useMemo(() => data?.results ?? [], [data]);
  const pagination = data?.pagination;
  const manualOrder = folderId !== null && !params._q && !params.filters && !params.sort;
  const actions = useEntryListActions({
    folderId,
    rows: results,
    pagination,
    error,
    toRef: (row: EntryRow) => ({ contentType: uid, documentId: row.documentId }),
    canMove,
    manualOrder,
  });

  const headers = React.useMemo<Header[]>(() => {
    const layoutHeaders = (list?.layout ?? []).map((header: any) => ({
      ...header,
      label: typeof header.label === 'string' ? header.label : formatMessage(header.label),
      sortable: !manualOrder && Boolean(header.sortable),
    }));
    if (schema?.options?.draftAndPublish) {
      layoutHeaders.push({
        name: 'status',
        label: formatMessage({
          id: 'content-manager.containers.list.table-headers.status',
          defaultMessage: 'Status',
        }),
        sortable: false,
        attribute: { type: 'custom' },
      });
    }
    return layoutHeaders;
  }, [list, schema, manualOrder, formatMessage]);

  const renderCell = (row: EntryRow, header: Header) => {
    if (header.name === 'status') {
      return <DocumentStatus status={row.status ?? 'draft'} maxWidth="min-content" />;
    }
    const base = header.name.split('.')[0];
    if (base === 'createdBy' || base === 'updatedBy') {
      return <Typography textColor="neutral800">{getDisplayName(row[base])}</Typography>;
    }
    if (header.name === 'documentId') {
      return (
        <Typography textColor="neutral800" ellipsis maxWidth="30rem">
          {row.documentId}
        </Typography>
      );
    }
    if (typeof header.cellFormatter === 'function') {
      return header.cellFormatter(row, header);
    }
    return (
      <CellContent
        content={row[base]}
        attribute={header.attribute}
        mainField={header.mainField}
        name={header.name}
      />
    );
  };

  const total = pagination?.total ?? type.count;

  return (
    <RowDropStyles>
      <Box paddingBottom={6}>
        <Flex
          justifyContent="space-between"
          alignItems="center"
          paddingBottom={3}
          gap={4}
          wrap="wrap"
        >
          <Typography variant="delta" tag="h2">
            {type.displayName}{' '}
            <Typography variant="delta" textColor="neutral500">
              ({total})
            </Typography>
          </Typography>
        </Flex>

        <Table.Root
          rows={results}
          headers={headers as any}
          isLoading={isLoading || isFetching || isLoadingLayout}
          selectedRows={actions.selectedRows}
          onSelectedRowsChange={actions.onSelectedRowsChange}
        >
          {schema && list ? (
            <EntryFilters schema={schema} layout={list}>
              <Flex direction="column" alignItems="stretch" gap={2} paddingBottom={4}>
                <Flex gap={2} alignItems="center" wrap="wrap">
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
                  <EntryFilters.Trigger />
                  <EntryFilters.Popover />
                  {canMove && <SelectionMoveButton onClick={actions.openMoveDialogForSelection} />}
                </Flex>
                <EntryFilters.List />
              </Flex>
            </EntryFilters>
          ) : null}

          <Table.Content>
            <Table.Head>
              {canMove && <Table.HeaderCheckboxCell />}
              {headers.map((header) => (
                <Table.HeaderCell key={header.name} {...(header as any)} />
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
              {results.map((row, index) => (
                <TableRow
                  {...actions.rowDragProps(row)}
                  key={row.documentId}
                  cursor="pointer"
                  onClick={() => navigate(editEntryRoute(uid, row.documentId, locale))}
                >
                  {canMove && <Table.CheckboxCell id={row.id} />}
                  {headers.map((header) => (
                    <TableCell key={header.name}>{renderCell(row, header)}</TableCell>
                  ))}
                  <TableCell onClick={(event: React.MouseEvent) => event.stopPropagation()}>
                    <Flex justifyContent="flex-end">
                      <EntryRowActions
                        contentType={uid}
                        documentId={row.documentId}
                        locale={locale}
                        canMove={canMove}
                        canReorder={manualOrder}
                        canMoveUp={actions.canMoveUp(index)}
                        canMoveDown={actions.canMoveDown(index)}
                        onMove={() => actions.openMoveDialog(row)}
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
      </Box>
    </RowDropStyles>
  );
};

export { TypeSection };
