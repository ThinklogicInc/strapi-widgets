import { MenuItem, SimpleMenu } from '@strapi/design-system';
import { Plus } from '@strapi/icons';
import { useAuth } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router-dom';
import type { EnabledContentType } from '../types';
import { getTranslation } from '../utils/getTranslation';
import { createEntryRoute } from '../utils/routes';

const CM_CREATE_ACTION = 'plugin::content-manager.explorer.create';

interface CreateEntryMenuProps {
  types: EnabledContentType[];
  folderId: number | null;
  locale?: string;
}

const CreateEntryMenu = ({ types, folderId, locale }: CreateEntryMenuProps) => {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const permissions = useAuth('CreateEntryMenu', (state) => state.permissions);

  const creatable = types.filter((type) =>
    permissions.some(
      (permission) => permission.action === CM_CREATE_ACTION && permission.subject === type.uid
    )
  );

  if (creatable.length === 0) {
    return null;
  }

  return (
    <SimpleMenu
      label={formatMessage({ id: getTranslation('entry.create'), defaultMessage: 'Create entry' })}
      startIcon={<Plus />}
    >
      {creatable.map((type) => (
        <MenuItem
          key={type.uid}
          onSelect={() => navigate(createEntryRoute(type.uid, folderId, locale))}
        >
          {type.displayName}
        </MenuItem>
      ))}
    </SimpleMenu>
  );
};

export { CreateEntryMenu };
