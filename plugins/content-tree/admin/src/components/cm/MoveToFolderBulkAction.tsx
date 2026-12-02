import type { BulkActionComponent } from '@strapi/content-manager/strapi-admin';
import { Folder } from '@strapi/icons';
import { useIntl } from 'react-intl';
import { useContentTreePermissions } from '../../hooks/useContentTreePermissions';
import { useGetContentTreeSettingsQuery } from '../../services/api';
import { getTranslation } from '../../utils/getTranslation';
import { MoveToFolderForm } from '../MoveToFolderDialog';

/** "Move to folder" bulk action on Content Manager list views of enabled content types. */
const MoveToFolderBulkAction: BulkActionComponent = ({ documents, model, collectionType }) => {
  const { formatMessage } = useIntl();
  const { canMoveItems } = useContentTreePermissions();
  const { data: settings } = useGetContentTreeSettingsQuery(undefined, {
    skip: collectionType !== 'collection-types',
  });

  const isEnabled = Boolean(settings?.enabledContentTypes.some((type) => type.uid === model));
  if (!isEnabled || !canMoveItems || documents.length === 0) {
    return null;
  }

  const entries = documents.map((document) => ({
    contentType: model,
    documentId: document.documentId,
  }));
  const label = formatMessage({
    id: getTranslation('bulk.moveTo'),
    defaultMessage: 'Move to folder',
  });

  return {
    label,
    icon: <Folder />,
    variant: 'secondary',
    dialog: {
      type: 'modal',
      title: label,
      content: ({ onClose }) => (
        <MoveToFolderForm entries={entries} onCancel={onClose} onMoved={() => onClose()} />
      ),
    },
  };
};

MoveToFolderBulkAction.displayName = 'ContentTreeMoveToFolderBulkAction';

export { MoveToFolderBulkAction };
