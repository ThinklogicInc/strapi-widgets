import { Box, Flex, Grid, Typography } from '@strapi/design-system';
import { Folder } from '@strapi/icons';
import * as React from 'react';
import { useIntl } from 'react-intl';
import { NavLink } from 'react-router-dom';
import { styled } from 'styled-components';
import type { SummaryChild } from '../types';
import { getTranslation } from '../utils/getTranslation';
import { folderRoute } from '../utils/routes';

const CardLink = styled(NavLink)`
  display: block;
  text-decoration: none;
  border-radius: ${({ theme }) => theme.borderRadius};

  &:focus-visible {
    outline: 2px solid ${({ theme }) => theme.colors.primary600};
    outline-offset: 2px;
  }
`;

interface SubfolderGridProps {
  folders: SummaryChild[];
  search?: string;
  /** Extra props per card, such as drag and drop handlers. */
  getCardProps?: (id: number) => React.HTMLAttributes<HTMLAnchorElement> & { draggable?: boolean };
  /** The card highlighted as a drop target. */
  dropTargetId?: number | null;
}

const SubfolderGrid = ({ folders, search, getCardProps, dropTargetId }: SubfolderGridProps) => {
  const { formatMessage } = useIntl();

  if (folders.length === 0) {
    return null;
  }

  return (
    <Box paddingBottom={6}>
      <Typography variant="delta" tag="h2" paddingBottom={3}>
        {formatMessage({ id: getTranslation('folder.subfolders'), defaultMessage: 'Subfolders' })}{' '}
        <Typography variant="delta" textColor="neutral500">
          ({folders.length})
        </Typography>
      </Typography>
      <Grid.Root gap={4}>
        {folders.map((folder) => (
          <Grid.Item key={folder.id} col={3} s={6} xs={12} direction="column" alignItems="stretch">
            <CardLink {...getCardProps?.(folder.id)} to={folderRoute(folder.id, search)}>
              <Box
                background={dropTargetId === folder.id ? 'primary100' : 'neutral0'}
                borderColor={dropTargetId === folder.id ? 'primary600' : 'neutral150'}
                hasRadius
                shadow="tableShadow"
                padding={4}
                height="100%"
              >
                <Flex gap={3} alignItems="flex-start">
                  <Box color="neutral500" shrink={0} paddingTop={1}>
                    <Folder width="2rem" height="2rem" />
                  </Box>
                  <Flex direction="column" alignItems="flex-start" gap={1} minWidth={0}>
                    <Typography fontWeight="semiBold" textColor="neutral800" ellipsis>
                      {folder.name}
                    </Typography>
                    <Typography variant="pi" textColor="neutral600">
                      {formatMessage(
                        {
                          id: getTranslation('folder.children.count'),
                          defaultMessage: '{count} subfolders',
                        },
                        { count: folder.childCount }
                      )}
                      {' · '}
                      {formatMessage(
                        {
                          id: getTranslation('folder.items.count'),
                          defaultMessage: '{count} entries',
                        },
                        { count: folder.itemCount }
                      )}
                    </Typography>
                  </Flex>
                </Flex>
              </Box>
            </CardLink>
          </Grid.Item>
        ))}
      </Grid.Root>
    </Box>
  );
};

export { SubfolderGrid };
