import { Typography } from '@strapi/design-system';
import { useIntl } from 'react-intl';

/**
 * A compact port of the Content Manager's list cell rendering. Media, relations and
 * components are summarised as text; scalar values are formatted like the Content Manager.
 */
interface CellContentProps {
  content: any;
  attribute: { type: string; [key: string]: any };
  mainField?: { name: string; type: string };
  name: string;
}

const isSingleRelation = (relation: string) =>
  ['oneToOne', 'manyToOne', 'oneToOneMorph'].includes(relation);

const isEmptyValue = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0);

const CellContent = ({ content, attribute, mainField, name }: CellContentProps) => {
  const { formatDate, formatTime, formatNumber, formatMessage } = useIntl();
  const isIdColumn = name === 'id';
  const type = attribute.type;

  let text: string | null = null;

  switch (type) {
    case 'media': {
      if (attribute.multiple) {
        const count = Array.isArray(content) ? content.length : (content?.count ?? 0);
        text = count > 0 ? `${count} file${count === 1 ? '' : 's'}` : null;
      } else {
        text = content?.name ?? null;
      }
      break;
    }
    case 'relation': {
      if (isSingleRelation(attribute.relation)) {
        const value = content?.[mainField?.name ?? 'id'];
        text = isEmptyValue(value) ? null : String(value);
      } else {
        const count = Array.isArray(content) ? content.length : (content?.count ?? 0);
        text = count > 0 ? `${count} item${count === 1 ? '' : 's'}` : null;
      }
      break;
    }
    case 'component': {
      if (attribute.repeatable) {
        const count = Array.isArray(content) ? content.length : 0;
        text = count > 0 ? `${count} item${count === 1 ? '' : 's'}` : null;
      } else {
        const value = content?.[mainField?.name ?? 'id'];
        text = isEmptyValue(value) ? null : String(value);
      }
      break;
    }
    case 'boolean': {
      if (content === null || content === undefined) {
        text = null;
      } else {
        text = formatMessage({
          id: content
            ? 'app.components.ToggleCheckbox.on-label'
            : 'app.components.ToggleCheckbox.off-label',
          defaultMessage: content ? 'true' : 'false',
        });
      }
      break;
    }
    case 'date': {
      text = content ? formatDate(new Date(`${content}T00:00:00`), { dateStyle: 'full' }) : null;
      break;
    }
    case 'datetime': {
      text = content ? formatDate(content, { dateStyle: 'full', timeStyle: 'short' }) : null;
      break;
    }
    case 'time': {
      if (content) {
        const [hour, minute, second] = String(content).split(':');
        const date = new Date();
        date.setHours(Number(hour), Number(minute), Number(second ?? 0));
        text = formatTime(date, { timeStyle: 'short' });
      }
      break;
    }
    case 'float':
    case 'decimal': {
      text =
        typeof content === 'number' ? formatNumber(content, { maximumFractionDigits: 20 }) : null;
      break;
    }
    case 'integer':
    case 'biginteger': {
      text =
        typeof content === 'number' || typeof content === 'string'
          ? formatNumber(Number(content), { maximumFractionDigits: 0, useGrouping: !isIdColumn })
          : null;
      break;
    }
    case 'json': {
      text = isEmptyValue(content) ? null : JSON.stringify(content);
      break;
    }
    case 'enumeration':
    case 'string':
    case 'text':
    case 'email':
    case 'uid':
    case 'richtext':
    case 'blocks':
    default: {
      if (isEmptyValue(content)) {
        text = null;
      } else if (typeof content === 'object') {
        text = JSON.stringify(content);
      } else {
        text = String(content);
      }
    }
  }

  return (
    <Typography maxWidth="30rem" ellipsis textColor="neutral800" title={text ?? undefined}>
      {text ?? '-'}
    </Typography>
  );
};

export { CellContent };
