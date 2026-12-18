import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
  faBasketShopping,
  faCalendarWeek,
  faBowlFood,
  faSnowflake,
  faUsers,
} from '@fortawesome/free-solid-svg-icons';
import { PERMISSIONS, type FamilyPermission } from '@sevenbowls/shared';

import { areaPath, type Area } from '../router/paths';

/** One entry of the main navigation. */
export interface NavItem {
  area: Area;
  path: string;
  icon: IconDefinition;
  /** The entry is shown only to a user holding this permission. */
  permission: FamilyPermission;
}

/**
 * The main navigation, fixed in Slice 4 (Notes/sevenbowls-plan.md §2.9): from
 * here on it only grows. The label of an entry is `nav.<area>` in the
 * catalogues; the order is the order on screen.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    area: 'plan',
    path: areaPath('plan'),
    icon: faCalendarWeek,
    permission: PERMISSIONS.PLAN_READ,
  },
  {
    area: 'dishes',
    path: areaPath('dishes'),
    icon: faBowlFood,
    permission: PERMISSIONS.DISHES_READ,
  },
  {
    area: 'shopping',
    path: areaPath('shopping'),
    icon: faBasketShopping,
    permission: PERMISSIONS.SHOPPING_READ,
  },
  {
    area: 'fridge',
    path: areaPath('fridge'),
    icon: faSnowflake,
    // The fridge suggestion reads dishes and can plan one (§2.7).
    permission: PERMISSIONS.DISHES_READ,
  },
  {
    area: 'family',
    path: areaPath('family'),
    icon: faUsers,
    permission: PERMISSIONS.FAMILY_MEMBERS,
  },
];

/**
 * The entries a user may see: areas without the permission disappear
 * (eunomia's CR-26, §2.4). `null` means no session is known (the style
 * guide in a dev build): then every area is shown. Since Slice 8 the areas
 * themselves need a session.
 */
export function visibleNavItems(
  items: readonly NavItem[],
  permissions: ReadonlySet<string> | null,
): NavItem[] {
  if (permissions === null) return [...items];
  return items.filter((item) => permissions.has(item.permission));
}
