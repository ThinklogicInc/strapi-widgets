import {
  Box,
  Breadcrumbs,
  Button,
  Crumb,
  CrumbLink,
  EmptyStateLayout,
  Flex,
  LinkButton,
  SingleSelect,
  SingleSelectOption,
  Typography,
} from '@strapi/design-system';
import { Cog, Folder, Plus } from '@strapi/icons';
import { Layouts, Page, SubNav, useQueryParams } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';
import { NavLink, useNavigate, useParams } from 'react-router-dom';

import { BreadcrumbMenu } from '../components/BreadcrumbMenu';
import { CreateEntryMenu } from '../components/CreateEntryMenu';
import { DeleteFolderDialog } from '../components/DeleteFolderDialog';
import { FolderActionsMenu } from '../components/FolderActionsMenu';
import { FolderFormDialog, type FolderFormMode } from '../components/FolderFormDialog';
import { FolderTree } from '../components/FolderTree';
import { LocaleSelect } from '../components/LocaleSelect';
import { MixedEntriesTable } from '../components/MixedEntriesTable';
import { MoveFolderDialog } from '../components/MoveFolderDialog';
import { SubfolderGrid } from '../components/SubfolderGrid';
import { TypeSection } from '../components/TypeSection';
import { useContentTreePermissions } from '../hooks/useContentTreePermissions';
import { useExpandedFolders } from '../hooks/useExpandedFolders';
import { useFolderDrop } from '../hooks/useFolderDrop';
import {
  useGetContentTreeFolderSummaryQuery,
  useGetContentTreeFoldersQuery,
} from '../services/api';
import { beginDrag, endDrag } from '../utils/dnd';
import { getTranslation } from '../utils/getTranslation';
import { getLocale, type PageQuery } from '../utils/query';
import { folderRoute } from '../utils/routes';
import { collapseBreadcrumb, findNode, getAncestorIds, getBreadcrumb } from '../utils/tree';

const ALL_TYPES = '__all__';
/** The plugin's page under Settings (admin-relative; the admin router adds `/admin`). */
const SETTINGS_ROUTE = '/settings/content-tree';

const parseFolderParam = (value: string | undefined): number | null => {
  if (!value) {
    return null;
  }
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const FolderPage = () => {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const { folderId: rawFolderId } = useParams<{ folderId?: string }>();
  const folderId = parseFolderParam(rawFolderId);
  const [{ query }, setQuery] = useQueryParams<PageQuery>();
  const locale = getLocale(query);
  const selectedType = typeof query.type === 'string' && query.type ? query.type : null;

  const permissions = useContentTreePermissions();
  const { data: tree = [], isLoading: isLoadingTree } = useGetContentTreeFoldersQuery();
  const {
    data: summary,
    isLoading: isLoadingSummary,
    error: summaryError,
  } = useGetContentTreeFolderSummaryQuery({ folderId, locale });
  const { expanded, toggle, expandMany } = useExpandedFolders();

  const [formMode, setFormMode] = React.useState<FolderFormMode | null>(null);
  const [isDeleteOpen, setIsDeleteOpen] = React.useState(false);
  const [isMoveOpen, setIsMoveOpen] = React.useState(false);

  // Reveal the current folder in the tree once per navigation, so the user can still collapse
  // its ancestors afterwards (the tree data is refetched after every change).
  const revealedFolder = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (folderId !== null && tree.length > 0 && revealedFolder.current !== folderId) {
      revealedFolder.current = folderId;
      expandMany(getAncestorIds(tree, folderId));
    }
  }, [folderId, tree, expandMany]);

  React.useEffect(() => {
    if (summaryError && (summaryError as any)?.status === 404) {
      navigate(folderRoute(null), { replace: true });
    }
  }, [summaryError, navigate]);

  const rootLabel = formatMessage({ id: getTranslation('root.label'), defaultMessage: 'Root' });
  const pluginName = formatMessage({
    id: getTranslation('plugin.name'),
    defaultMessage: 'Content Tree',
  });
  const breadcrumb = getBreadcrumb(tree, folderId);
  // Deep folders: Root › … › parent › current, with the other ancestors behind the "…" menu.
  const { hidden: hiddenCrumbs, visible: visibleCrumbs } = collapseBreadcrumb(breadcrumb);
  const currentNode = findNode(tree, folderId);
  const parentNode = currentNode?.parentId ? findNode(tree, currentNode.parentId) : undefined;
  const siblings = currentNode ? (parentNode ? parentNode.children : tree) : [];
  const siblingIndex = currentNode ? siblings.findIndex((node) => node.id === currentNode.id) : -1;
  const title = currentNode?.name ?? summary?.folder?.name ?? rootLabel;
  const maxDepth = summary?.maxDepth ?? 3;
  const currentDepth = currentNode?.depth ?? 0;
  const canAddSubfolder = permissions.canManageFolders && currentDepth < maxDepth;

  // Drag and drop: entries and folders onto folders in the sidebar tree and onto subfolder cards.
  const revealFolder = (targetId: number | null) => {
    if (targetId !== null) {
      expandMany([...getAncestorIds(tree, targetId), targetId]);
    }
  };
  const { overId: dropTargetId, dropProps } = useFolderDrop({
    tree,
    maxDepth,
    canMoveItems: permissions.canMoveItems,
    canManageFolders: permissions.canManageFolders,
    onFolderMoved: revealFolder,
  });
  /** Drop target everywhere; drag source for folders when the user may manage them. */
  const folderDndProps = (id: number | null) => {
    const node = id === null ? undefined : findNode(tree, id);
    return {
      ...dropProps(id),
      ...(node && permissions.canManageFolders
        ? {
            draggable: true,
            onDragStart: (event: React.DragEvent) =>
              beginDrag(event, { kind: 'folder', folderId: node.id }, node.name),
            onDragEnd: endDrag,
          }
        : {}),
    };
  };

  /** Keeps the locale when navigating to another folder; drops type, search, filters and paging. */
  const carriedSearch = React.useMemo(() => {
    const parts: string[] = [];
    if (locale) {
      parts.push(`plugins[i18n][locale]=${encodeURIComponent(locale)}`);
    }
    return parts.join('&');
  }, [locale]);

  const goToFolder = (id: number | null) => navigate(folderRoute(id, carriedSearch));

  const handleTypeChange = (value: string | number) => {
    const type = String(value) === ALL_TYPES ? undefined : String(value);
    setQuery({
      type,
      page: 1,
      pageSize: undefined,
      sort: undefined,
      _q: undefined,
      filters: undefined,
    } as any);
  };

  const handleLocaleChange = (next: string) => {
    setQuery({ plugins: { ...(query.plugins ?? {}), i18n: { locale: next } }, page: 1 } as any);
  };

  const types = summary?.types ?? [];
  const visibleTypes = selectedType ? types.filter((type) => type.uid === selectedType) : types;
  const children = summary?.children ?? [];
  // Counts come from the summary, which reports what the user can see and is refetched after
  // every move, so the empty state never depends on a previously displayed folder.
  const totalEntries = types.reduce((sum, type) => sum + type.count, 0);
  const isEmptyFolder = !isLoadingSummary && children.length === 0 && totalEntries === 0;

  const sideNav = (
    <SubNav.Main aria-label={pluginName}>
      <SubNav.Header label={pluginName} />
      {/* `overflow: auto` lets a deep branch scroll sideways instead of squeezing its labels. */}
      <Box paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={4} overflow="auto">
        {isLoadingTree ? (
          <Box padding={4}>
            <Typography variant="pi" textColor="neutral500">
              {formatMessage({ id: getTranslation('common.loading'), defaultMessage: 'Loading' })}
            </Typography>
          </Box>
        ) : (
          <FolderTree
            nodes={tree}
            selectedId={folderId}
            expanded={expanded}
            onToggle={toggle}
            onSelect={goToFolder}
            getRowProps={folderDndProps}
            dropTargetId={dropTargetId}
            showCounts
            ariaLabel={formatMessage({
              id: getTranslation('tree.header'),
              defaultMessage: 'Folders',
            })}
          />
        )}
      </Box>
    </SubNav.Main>
  );

  const folderMenu =
    currentNode && permissions.canManageFolders ? (
      <FolderActionsMenu
        folder={currentNode}
        index={siblingIndex}
        siblingCount={siblings.length}
        onRename={() => setFormMode({ kind: 'rename', id: currentNode.id, name: currentNode.name })}
        onMove={() => setIsMoveOpen(true)}
        onDelete={() => setIsDeleteOpen(true)}
      />
    ) : null;

  return (
    <Layouts.Root sideNav={sideNav}>
      <Page.Title>{`${pluginName} - ${title}`}</Page.Title>
      <Page.Main>
        <Layouts.Header
          title={title}
          subtitle={
            <Breadcrumbs label={pluginName}>
              {folderId === null ? (
                <Crumb isCurrent>{rootLabel}</Crumb>
              ) : (
                <CrumbLink tag={NavLink} to={folderRoute(null, carriedSearch)}>
                  {rootLabel}
                </CrumbLink>
              )}
              {hiddenCrumbs.length > 0 && (
                <BreadcrumbMenu
                  aria-label={formatMessage(
                    {
                      id: getTranslation('breadcrumbs.hidden'),
                      defaultMessage: 'Show the folders above {name}',
                    },
                    { name: visibleCrumbs[0]?.name ?? '' }
                  )}
                  items={hiddenCrumbs}
                  onSelect={goToFolder}
                />
              )}
              {visibleCrumbs.map((node, index) =>
                index === visibleCrumbs.length - 1 ? (
                  <Crumb key={node.id} isCurrent>
                    {node.name}
                  </Crumb>
                ) : (
                  <CrumbLink key={node.id} tag={NavLink} to={folderRoute(node.id, carriedSearch)}>
                    {node.name}
                  </CrumbLink>
                )
              )}
            </Breadcrumbs>
          }
          secondaryAction={folderMenu}
          primaryAction={
            <Flex gap={2}>
              {permissions.canChangeSettings && (
                <LinkButton
                  tag={NavLink}
                  to={SETTINGS_ROUTE}
                  variant="tertiary"
                  startIcon={<Cog />}
                >
                  {formatMessage({
                    id: getTranslation('settings.open'),
                    defaultMessage: 'Settings',
                  })}
                </LinkButton>
              )}
              {canAddSubfolder && (
                <Button
                  variant="secondary"
                  startIcon={<Folder />}
                  onClick={() =>
                    setFormMode({ kind: 'create', parentId: folderId, parentName: title })
                  }
                >
                  {formatMessage({
                    id: getTranslation(folderId === null ? 'folder.new' : 'folder.subfolder'),
                    defaultMessage: folderId === null ? 'New folder' : 'Add subfolder',
                  })}
                </Button>
              )}
              <CreateEntryMenu types={types} folderId={folderId} locale={locale} />
            </Flex>
          }
        />

        <Layouts.Action
          startActions={
            <Flex gap={2} alignItems="center" wrap="wrap">
              {types.length > 0 && (
                <SingleSelect
                  aria-label={formatMessage({
                    id: getTranslation('types.filter'),
                    defaultMessage: 'Content type',
                  })}
                  size="S"
                  value={selectedType ?? ALL_TYPES}
                  onChange={handleTypeChange}
                >
                  <SingleSelectOption value={ALL_TYPES}>
                    {formatMessage({
                      id: getTranslation('types.all'),
                      defaultMessage: 'All types',
                    })}
                  </SingleSelectOption>
                  {types.map((type) => (
                    <SingleSelectOption key={type.uid} value={type.uid}>
                      {type.displayName} ({type.count})
                    </SingleSelectOption>
                  ))}
                </SingleSelect>
              )}
              <LocaleSelect value={locale} onChange={handleLocaleChange} />
            </Flex>
          }
        />

        <Layouts.Content>
          {isLoadingSummary ? (
            <Page.Loading />
          ) : (
            <>
              {!selectedType && (
                <SubfolderGrid
                  folders={children}
                  search={carriedSearch}
                  getCardProps={folderDndProps}
                  dropTargetId={dropTargetId}
                />
              )}

              {types.length === 0 && (
                <EmptyStateLayout
                  icon={<Folder width="6rem" height="6rem" />}
                  content={formatMessage({
                    id: getTranslation('types.none.message'),
                    defaultMessage:
                      'No content types are enabled yet. Choose them in Settings → Content Tree → Configuration.',
                  })}
                  action={
                    permissions.canChangeSettings ? (
                      <LinkButton
                        tag={NavLink}
                        to={SETTINGS_ROUTE}
                        variant="secondary"
                        startIcon={<Cog />}
                      >
                        {formatMessage({
                          id: getTranslation('settings.open'),
                          defaultMessage: 'Settings',
                        })}
                      </LinkButton>
                    ) : undefined
                  }
                />
              )}

              {types.length > 0 && selectedType && visibleTypes.length === 0 && (
                <EmptyStateLayout
                  icon={<Folder width="6rem" height="6rem" />}
                  content={formatMessage({
                    id: getTranslation('types.noReadable'),
                    defaultMessage: 'You do not have permission to read this content type.',
                  })}
                  action={
                    <Button variant="secondary" onClick={() => handleTypeChange(ALL_TYPES)}>
                      {formatMessage({
                        id: getTranslation('types.all'),
                        defaultMessage: 'All types',
                      })}
                    </Button>
                  }
                />
              )}

              {selectedType && visibleTypes.length === 1 && (
                <TypeSection
                  key={`${folderId ?? 'root'}:${selectedType}`}
                  folderId={folderId}
                  type={visibleTypes[0]}
                  canMove={permissions.canMoveItems}
                />
              )}

              {!selectedType && types.length > 0 && !isEmptyFolder && (
                <MixedEntriesTable
                  key={folderId ?? 'root'}
                  folderId={folderId}
                  canMove={permissions.canMoveItems}
                />
              )}

              {!selectedType && types.length > 0 && isEmptyFolder && (
                <EmptyStateLayout
                  icon={<Folder width="6rem" height="6rem" />}
                  content={formatMessage({
                    id: getTranslation('folder.empty.message'),
                    defaultMessage:
                      'Create an entry here or move existing entries into this folder.',
                  })}
                  action={
                    canAddSubfolder ? (
                      <Button
                        variant="secondary"
                        startIcon={<Plus />}
                        onClick={() =>
                          setFormMode({ kind: 'create', parentId: folderId, parentName: title })
                        }
                      >
                        {formatMessage({
                          id: getTranslation('folder.subfolder'),
                          defaultMessage: 'Add subfolder',
                        })}
                      </Button>
                    ) : undefined
                  }
                />
              )}
            </>
          )}
        </Layouts.Content>
      </Page.Main>

      <FolderFormDialog
        open={formMode !== null}
        onOpenChange={(open) => {
          if (!open) {
            setFormMode(null);
          }
        }}
        mode={formMode}
      />
      <DeleteFolderDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        folder={currentNode ? { id: currentNode.id, name: currentNode.name } : null}
        parentName={parentNode?.name ?? rootLabel}
        onDeleted={() => goToFolder(currentNode?.parentId ?? null)}
      />
      <MoveFolderDialog
        open={isMoveOpen}
        onOpenChange={setIsMoveOpen}
        folderId={currentNode?.id ?? null}
        maxDepth={maxDepth}
        // Open the new parent and its ancestors so the moved folder stays visible in the tree.
        onMoved={revealFolder}
      />
    </Layouts.Root>
  );
};

export { FolderPage };
