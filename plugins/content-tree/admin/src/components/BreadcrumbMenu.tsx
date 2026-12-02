import { Menu } from '@strapi/design-system';
import { styled } from 'styled-components';

/** Crumb-styled trigger, the same rules the design system applies to its CrumbSimpleMenu. */
const CrumbTrigger = styled(Menu.Trigger)`
  padding: ${({ theme }) => `${theme.spaces[1]} ${theme.spaces[2]}`};
  height: unset;

  :hover,
  :focus {
    background-color: ${({ theme }) => theme.colors.neutral200};
  }
`;

interface BreadcrumbMenuProps {
  'aria-label': string;
  /** Folders the "…" crumb stands for, outermost first. */
  items: Array<{ id: number; name: string }>;
  onSelect: (id: number) => void;
}

/**
 * The "…" crumb of a collapsed breadcrumb, listing the folders it stands for. The design
 * system's CrumbSimpleMenu is the same pattern (the Media Library uses it), but its list is
 * capped at 15rem, four rows, and cannot be configured; a branch at the depth ceiling hides up
 * to 18 folders here, so this menu is taller.
 */
const BreadcrumbMenu = ({ 'aria-label': ariaLabel, items, onSelect }: BreadcrumbMenuProps) => (
  <Menu.Root>
    <CrumbTrigger variant="ghost" size="S" endIcon={null} aria-label={ariaLabel}>
      …
    </CrumbTrigger>
    <Menu.Content maxHeight="min(32rem, 60vh)" popoverPlacement="bottom-start">
      {items.map((item) => (
        <Menu.Item key={item.id} onSelect={() => onSelect(item.id)}>
          {item.name}
        </Menu.Item>
      ))}
    </Menu.Content>
  </Menu.Root>
);

export { BreadcrumbMenu };
