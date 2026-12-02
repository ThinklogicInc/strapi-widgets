import type { PanelComponent } from '@strapi/content-manager/strapi-admin';

import { Button, Flex, Tooltip, Typography } from '@strapi/design-system';
import { Folder } from '@strapi/icons';
import { useAPIErrorHandler, useNotification, useQueryParams } from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';
import { FOLDER_QUERY_PLUGIN_KEY } from '../../constants';
import { useContentTreePermissions } from '../../hooks/useContentTreePermissions';
import { PLUGIN_ID } from '../../pluginId';
import {
  useGetContentTreeFoldersQuery,
  useGetContentTreeSettingsQuery,
  useLookupContentTreePlacementQuery,
  useMoveContentTreeItemsMutation,
} from '../../services/api';
import { getTranslation } from '../../utils/getTranslation';
import { readPendingFolderId } from '../../utils/routes';
import { abbreviateNames, findNode } from '../../utils/tree';
import { MoveToFolderDialog } from '../MoveToFolderDialog';

/**
 * The create form remembers, per tab, which folder a new entry of a type should land in. The
 * edit view only honours the folder hint in its URL when that memory is present, so a reload or
 * a Back to an old URL never moves an existing entry.
 */
const pendingKey = (model: string) => `${PLUGIN_ID}:pending-placement:${model}`;

const readArmedFolder = (model: string): number | null => {
  try {
    const value = Number(window.sessionStorage.getItem(pendingKey(model)));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

const setArmedFolder = (model: string, folderId: number | null) => {
  try {
    if (folderId === null) {
      window.sessionStorage.removeItem(pendingKey(model));
    } else {
      window.sessionStorage.setItem(pendingKey(model), String(folderId));
    }
  } catch {
    // Without session storage the entry simply stays in the root.
  }
};

/**
 * "Folder" side panel on the Content Manager edit view. Shows where the entry lives and lets
 * the user change it. On a create form opened from a folder, it places the entry in that
 * folder right after the first save (the Content Manager keeps the query string across the
 * redirect to the new document's URL), then removes the hint from the URL.
 */
const FolderPanel: PanelComponent = ({ model, documentId, collectionType }) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [{ query }, setQuery] = useQueryParams<any>();
  const pendingFolderId = readPendingFolderId(query);
  const isCollectionType = collectionType === 'collection-types';

  const { data: settings, error: settingsError } = useGetContentTreeSettingsQuery(undefined, {
    skip: !isCollectionType,
  });
  const isEnabled = Boolean(settings?.enabledContentTypes.some((type) => type.uid === model));

  const { currentData: lookup } = useLookupContentTreePlacementQuery(
    { contentType: model, documentId: documentId as string },
    { skip: !documentId || !isEnabled }
  );
  const { data: tree = [] } = useGetContentTreeFoldersQuery(undefined, { skip: !isEnabled });
  const { canMoveItems, isLoading: isLoadingPermissions } = useContentTreePermissions();
  const [moveItems] = useMoveContentTreeItemsMutation();
  const [isDialogOpen, setIsDialogOpen] = React.useState(false);
  const appliedFor = React.useRef<string | null>(null);

  // Create form opened from a folder: remember the folder for the first save in this tab.
  React.useEffect(() => {
    if (!documentId && pendingFolderId && isEnabled) {
      setArmedFolder(model, pendingFolderId);
    }
  }, [documentId, pendingFolderId, isEnabled, model]);

  // First render after that save: place the new entry, once, then drop the hint.
  React.useEffect(() => {
    if (
      !documentId ||
      !pendingFolderId ||
      !isEnabled ||
      !lookup ||
      isLoadingPermissions ||
      appliedFor.current === documentId
    ) {
      return;
    }
    appliedFor.current = documentId;
    const armed = readArmedFolder(model) === pendingFolderId;
    setArmedFolder(model, null);
    const { [FOLDER_QUERY_PLUGIN_KEY]: _hint, ...otherPlugins } = query.plugins ?? {};
    setQuery({ plugins: otherPlugins }, 'push', true);

    if (!armed || !canMoveItems || lookup.placement !== null) {
      return;
    }
    moveItems({
      entries: [{ contentType: model, documentId }],
      targetFolderId: pendingFolderId,
    }).then((result) => {
      if ('error' in result && result.error) {
        toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
        return;
      }
      toggleNotification({
        type: 'success',
        message: formatMessage(
          { id: getTranslation('panel.placed'), defaultMessage: 'Entry placed in "{name}"' },
          { name: findNode(tree, pendingFolderId)?.name ?? '' }
        ),
      });
    });
  }, [
    documentId,
    pendingFolderId,
    isEnabled,
    canMoveItems,
    isLoadingPermissions,
    lookup,
    model,
    moveItems,
    query.plugins,
    setQuery,
    tree,
    toggleNotification,
    formatAPIError,
    formatMessage,
  ]);

  if (!isCollectionType || settingsError || !isEnabled) {
    return null;
  }

  const pendingFolder = pendingFolderId ? findNode(tree, pendingFolderId) : undefined;
  const placement = lookup?.placement ?? null;
  const locationNames = placement
    ? [...placement.ancestors, placement.folder].map((folder) => folder.name)
    : null;
  // Deep placements are shortened to "first / … / parent / folder"; the full path is a tooltip.
  const fullLocation = locationNames?.join(' / ') ?? null;
  const location = locationNames ? abbreviateNames(locationNames).join(' / ') : null;
  const isAbbreviated = location !== null && location !== fullLocation;

  const content = (
    <Flex direction="column" alignItems="stretch" gap={3} width="100%">
      {!documentId ? (
        <Typography variant="omega" textColor="neutral600">
          {pendingFolder
            ? formatMessage(
                {
                  id: getTranslation('panel.pending'),
                  defaultMessage: 'Will be placed in "{name}" after the first save.',
                },
                { name: pendingFolder.name }
              )
            : formatMessage({
                id: getTranslation('panel.root'),
                defaultMessage: 'Not in a folder (root)',
              })}
        </Typography>
      ) : (
        <>
          <Flex gap={2} alignItems="flex-start">
            <Flex shrink={0} paddingTop={1} color="neutral500">
              <Folder />
            </Flex>
            {isAbbreviated ? (
              // The design-system tooltip has no width limit; a 20-level path needs to wrap.
              <Tooltip label={fullLocation} style={{ maxWidth: '32rem' }}>
                <Typography
                  variant="omega"
                  textColor="neutral800"
                  style={{ wordBreak: 'break-word' }}
                  tabIndex={0}
                >
                  {location}
                </Typography>
              </Tooltip>
            ) : (
              <Typography
                variant="omega"
                textColor="neutral800"
                style={{ wordBreak: 'break-word' }}
              >
                {location ??
                  formatMessage({
                    id: getTranslation('panel.root'),
                    defaultMessage: 'Not in a folder (root)',
                  })}
              </Typography>
            )}
          </Flex>
          {canMoveItems && (
            <Button variant="tertiary" fullWidth onClick={() => setIsDialogOpen(true)}>
              {formatMessage({ id: getTranslation('panel.change'), defaultMessage: 'Change' })}
            </Button>
          )}
          <MoveToFolderDialog
            open={isDialogOpen}
            onOpenChange={setIsDialogOpen}
            entries={[{ contentType: model, documentId }]}
            currentFolderId={placement?.folder.id ?? null}
          />
        </>
      )}
    </Flex>
  );

  return {
    title: formatMessage({ id: getTranslation('panel.title'), defaultMessage: 'Folder' }),
    content,
  };
};

FolderPanel.displayName = 'ContentTreeFolderPanel';

export { FolderPanel };
