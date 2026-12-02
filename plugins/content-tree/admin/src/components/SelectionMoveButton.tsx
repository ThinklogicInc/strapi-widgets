import { Button } from '@strapi/design-system';
import { Folder } from '@strapi/icons';
import { Table } from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';

import { getTranslation } from '../utils/getTranslation';

/**
 * "{n} rows selected · Move to folder", shown inside a Table.Root while rows are selected.
 * The admin's Table.ActionBar renders nothing when the selection is empty.
 */
const SelectionMoveButton = ({ onClick }: { onClick: () => void }) => {
  const { formatMessage } = useIntl();

  return (
    <Table.ActionBar>
      <Button variant="secondary" size="S" startIcon={<Folder />} onClick={onClick}>
        {formatMessage({ id: getTranslation('bulk.moveTo'), defaultMessage: 'Move to folder' })}
      </Button>
    </Table.ActionBar>
  );
};

export { SelectionMoveButton };
