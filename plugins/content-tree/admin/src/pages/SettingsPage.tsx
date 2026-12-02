import {
  Box,
  Button,
  Checkbox,
  Dialog,
  Field,
  Flex,
  Grid,
  NumberInput,
  Typography,
} from '@strapi/design-system';
import { Check, WarningCircle } from '@strapi/icons';
import {
  ConfirmDialog,
  Layouts,
  Page,
  useAPIErrorHandler,
  useNotification,
} from '@strapi/strapi/admin';
import * as React from 'react';
import { useIntl } from 'react-intl';

import { PERMISSIONS } from '../constants';
import {
  useGetContentTreeSettingsQuery,
  useLazyGetContentTreeOrphansQuery,
  usePurgeContentTreeOrphansMutation,
  useUpdateContentTreeSettingsMutation,
} from '../services/api';
import type { ContentTreeSettings } from '../types';
import { getTranslation } from '../utils/getTranslation';
import {
  getDepthProblem,
  getTypesHidingPlacements,
  isDraftChanged,
  type SettingsDraft,
  toggleContentType,
} from '../utils/settings';

/** A titled block on the settings page. */
const Section = ({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) => (
  <Box background="neutral0" hasRadius shadow="filterShadow" padding={6}>
    <Flex direction="column" alignItems="stretch" gap={4}>
      <Flex direction="column" alignItems="stretch" gap={1}>
        <Typography variant="delta" tag="h2">
          {title}
        </Typography>
        <Typography variant="pi" textColor="neutral600">
          {description}
        </Typography>
      </Flex>
      {children}
    </Flex>
  </Box>
);

const Notice = ({ children }: { children: React.ReactNode }) => (
  <Flex
    gap={2}
    alignItems="flex-start"
    background="warning100"
    borderColor="warning200"
    hasRadius
    padding={3}
  >
    <Box color="warning600" shrink={0} paddingTop={1}>
      <WarningCircle width="1.6rem" height="1.6rem" />
    </Box>
    <Typography variant="omega" textColor="warning700">
      {children}
    </Typography>
  </Flex>
);

const OrphanCleanup = () => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [checkOrphans, { data: report, isFetching }] = useLazyGetContentTreeOrphansQuery();
  const [purge, { isLoading: isPurging }] = usePurgeContentTreeOrphansMutation();
  const [isConfirmOpen, setIsConfirmOpen] = React.useState(false);

  const total = report ? report.missingEntry.length + report.missingContentType.length : 0;

  const handlePurge = async () => {
    const result = await purge();
    setIsConfirmOpen(false);
    if (!('data' in result)) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message: formatMessage(
        {
          id: getTranslation('settings.orphans.removed'),
          defaultMessage:
            '{count, plural, =0 {Nothing to remove} one {# leftover placement removed} other {# leftover placements removed}}',
        },
        { count: result.data.removed }
      ),
    });
    checkOrphans();
  };

  return (
    <Section
      title={formatMessage({
        id: getTranslation('settings.orphans.title'),
        defaultMessage: 'Clean up',
      })}
      description={formatMessage({
        id: getTranslation('settings.orphans.description'),
        defaultMessage:
          'Placements are removed automatically when an entry is deleted. Entries deleted another way (for example directly in the database), or content types removed from the project, can leave placements behind. They are never shown, but you can remove them here.',
      })}
    >
      <Flex gap={4} alignItems="center" wrap="wrap">
        <Button variant="secondary" onClick={() => checkOrphans()} loading={isFetching}>
          {formatMessage({
            id: getTranslation('settings.orphans.check'),
            defaultMessage: 'Check for leftover placements',
          })}
        </Button>
        {report && !isFetching && (
          <Typography variant="omega" textColor="neutral700">
            {formatMessage(
              {
                id: getTranslation('settings.orphans.found'),
                defaultMessage:
                  '{count, plural, =0 {No leftover placements} one {# leftover placement} other {# leftover placements}}',
              },
              { count: total }
            )}
          </Typography>
        )}
        {report && !isFetching && total > 0 && (
          <Button variant="danger-light" onClick={() => setIsConfirmOpen(true)} loading={isPurging}>
            {formatMessage(
              {
                id: getTranslation('settings.orphans.remove'),
                defaultMessage: 'Remove {count, plural, one {# placement} other {# placements}}',
              },
              { count: total }
            )}
          </Button>
        )}
      </Flex>
      <Dialog.Root open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
        <ConfirmDialog
          onConfirm={handlePurge}
          variant="danger"
          icon={<WarningCircle width="2.4rem" height="2.4rem" fill="danger600" />}
          title={formatMessage({
            id: getTranslation('settings.orphans.title'),
            defaultMessage: 'Clean up',
          })}
        >
          {formatMessage(
            {
              id: getTranslation('settings.orphans.confirm'),
              defaultMessage:
                'Remove {count, plural, one {# leftover placement} other {# leftover placements}}? Only the placement records are deleted; no content is affected.',
            },
            { count: total }
          )}
        </ConfirmDialog>
      </Dialog.Root>
    </Section>
  );
};

const SettingsForm = ({ settings }: { settings: ContentTreeSettings }) => {
  const { formatMessage } = useIntl();
  const { toggleNotification } = useNotification();
  const { formatAPIError } = useAPIErrorHandler();
  const [updateSettings, { isLoading: isSaving }] = useUpdateContentTreeSettingsMutation();

  const [draft, setDraft] = React.useState<SettingsDraft>({
    contentTypes: settings.contentTypes,
    maxDepth: settings.maxDepth,
  });

  // Follow the saved values after a save (or another admin's change picked up by a refetch).
  React.useEffect(() => {
    setDraft({ contentTypes: settings.contentTypes, maxDepth: settings.maxDepth });
  }, [settings.contentTypes, settings.maxDepth]);

  const depthProblem = getDepthProblem(draft.maxDepth, settings);
  const hiding = getTypesHidingPlacements(
    settings.contentTypes,
    draft.contentTypes,
    settings.availableContentTypes
  );
  const changed = isDraftChanged(draft, settings);

  const depthError =
    depthProblem === 'required'
      ? formatMessage({
          id: getTranslation('settings.depth.required'),
          defaultMessage: 'Enter a number of levels',
        })
      : depthProblem === 'range'
        ? formatMessage(
            {
              id: getTranslation('settings.depth.range'),
              defaultMessage: 'Use a whole number from {min} to {max}',
            },
            { min: settings.minMaxDepth, max: settings.maxMaxDepth }
          )
        : depthProblem === 'belowDeepest'
          ? formatMessage(
              {
                id: getTranslation('settings.depth.belowDeepest'),
                defaultMessage:
                  'Some folders are {deepest} levels deep. Move or delete them before lowering the limit below {deepest}.',
              },
              { deepest: settings.deepestFolderLevel }
            )
          : undefined;

  const handleSave = async () => {
    if (depthProblem || draft.maxDepth === null) {
      return;
    }
    const result = await updateSettings({
      contentTypes: draft.contentTypes,
      maxDepth: draft.maxDepth,
    });
    if ('error' in result && result.error) {
      toggleNotification({ type: 'danger', message: formatAPIError(result.error as any) });
      return;
    }
    toggleNotification({
      type: 'success',
      message: formatMessage({
        id: getTranslation('settings.saved'),
        defaultMessage: 'Settings saved',
      }),
    });
  };

  return (
    <>
      <Layouts.Header
        title={formatMessage({
          id: getTranslation('settings.title'),
          defaultMessage: 'Content Tree',
        })}
        subtitle={formatMessage({
          id: getTranslation('settings.subtitle'),
          defaultMessage:
            'Choose which content types can be organized in folders, and how deep folders can go.',
        })}
        primaryAction={
          <Button
            startIcon={<Check />}
            onClick={handleSave}
            loading={isSaving}
            disabled={!changed || Boolean(depthProblem)}
          >
            {formatMessage({ id: getTranslation('common.save'), defaultMessage: 'Save' })}
          </Button>
        }
      />
      <Layouts.Content>
        <Flex direction="column" alignItems="stretch" gap={6}>
          <Section
            title={formatMessage({
              id: getTranslation('settings.types.title'),
              defaultMessage: 'Content types',
            })}
            description={formatMessage({
              id: getTranslation('settings.types.description'),
              defaultMessage:
                'Entries of the selected types appear in the tree. Turning a type off hides its entries but keeps their folders; turning it back on puts them where they were. Only collection types shown in the Content Manager are listed.',
            })}
          >
            {settings.availableContentTypes.length === 0 ? (
              <Typography variant="omega" textColor="neutral600">
                {formatMessage({
                  id: getTranslation('settings.types.none'),
                  defaultMessage: 'This project has no collection types yet.',
                })}
              </Typography>
            ) : (
              <Grid.Root gap={4}>
                {settings.availableContentTypes.map((type) => (
                  <Grid.Item key={type.uid} col={6} s={12} direction="column" alignItems="stretch">
                    <Checkbox
                      name={`contentTypes.${type.uid}`}
                      checked={draft.contentTypes.includes(type.uid)}
                      onCheckedChange={(checked: boolean | 'indeterminate') =>
                        setDraft((current) => ({
                          ...current,
                          contentTypes: toggleContentType(
                            current.contentTypes,
                            type.uid,
                            checked === true
                          ),
                        }))
                      }
                    >
                      {type.displayName}
                    </Checkbox>
                    <Box paddingLeft={6}>
                      <Typography variant="pi" textColor="neutral500">
                        {type.placedCount > 0
                          ? formatMessage(
                              {
                                id: getTranslation('settings.types.placed'),
                                defaultMessage:
                                  '{uid} · {count, plural, one {# entry} other {# entries}} in folders',
                              },
                              { uid: type.uid, count: type.placedCount }
                            )
                          : type.uid}
                      </Typography>
                    </Box>
                  </Grid.Item>
                ))}
              </Grid.Root>
            )}
            {hiding.length > 0 && (
              <Notice>
                {formatMessage(
                  {
                    id: getTranslation('settings.types.hiding'),
                    defaultMessage:
                      '{types} will leave the tree ({count, plural, one {# entry} other {# entries}} in folders). Their folder placements are kept and come back if you turn the type on again.',
                  },
                  {
                    types: hiding.map((type) => type.displayName).join(', '),
                    count: hiding.reduce((sum, type) => sum + type.placedCount, 0),
                  }
                )}
              </Notice>
            )}
          </Section>

          <Section
            title={formatMessage({
              id: getTranslation('settings.depth.title'),
              defaultMessage: 'Folder depth',
            })}
            description={formatMessage({
              id: getTranslation('settings.depth.description'),
              defaultMessage:
                'How many levels of folders editors can create. Top-level folders are level 1, so 3 means a folder, a subfolder and a sub-subfolder.',
            })}
          >
            <Box maxWidth="32rem">
              <Field.Root
                name="maxDepth"
                error={depthError}
                hint={
                  settings.deepestFolderLevel > 0
                    ? formatMessage(
                        {
                          id: getTranslation('settings.depth.deepest'),
                          defaultMessage: 'Deepest folder today: level {deepest}',
                        },
                        { deepest: settings.deepestFolderLevel }
                      )
                    : formatMessage({
                        id: getTranslation('settings.depth.noFolders'),
                        defaultMessage: 'No folders yet',
                      })
                }
                required
              >
                <Field.Label>
                  {formatMessage({
                    id: getTranslation('settings.depth.label'),
                    defaultMessage: 'Maximum levels',
                  })}
                </Field.Label>
                <NumberInput
                  value={draft.maxDepth ?? undefined}
                  onValueChange={(value: number | undefined) =>
                    setDraft((current) => ({ ...current, maxDepth: value ?? null }))
                  }
                  step={1}
                  min={settings.minMaxDepth}
                  max={settings.maxMaxDepth}
                />
                <Field.Hint />
                <Field.Error />
              </Field.Root>
            </Box>
          </Section>

          <OrphanCleanup />
        </Flex>
      </Layouts.Content>
    </>
  );
};

const SettingsPage = () => {
  const { formatMessage } = useIntl();
  const { data: settings, isLoading, error } = useGetContentTreeSettingsQuery();

  const pageTitle = formatMessage({
    id: getTranslation('settings.page.title'),
    defaultMessage: 'Content Tree settings',
  });

  if (isLoading) {
    return <Page.Loading />;
  }
  if (error || !settings) {
    return <Page.Error />;
  }

  return (
    <Page.Main>
      <Page.Title>{pageTitle}</Page.Title>
      <SettingsForm settings={settings} />
    </Page.Main>
  );
};

const ProtectedSettingsPage = () => (
  <Page.Protect permissions={PERMISSIONS.settings}>
    <SettingsPage />
  </Page.Protect>
);

export { ProtectedSettingsPage };
