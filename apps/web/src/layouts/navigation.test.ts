import { PERMISSIONS, ROLE_PERMISSIONS } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import { AREAS, areaPath } from '../router/paths';
import { NAV_ITEMS, visibleNavItems } from './navigation';

describe('main navigation', () => {
  test('has one entry per area, in the fixed order', () => {
    expect(NAV_ITEMS.map((item) => item.area)).toEqual([...AREAS]);
    for (const item of NAV_ITEMS) expect(item.path).toBe(areaPath(item.area));
  });

  test('shows every entry while there is no session', () => {
    expect(visibleNavItems(NAV_ITEMS, null)).toHaveLength(NAV_ITEMS.length);
  });

  test('hides an area without its permission', () => {
    const child = new Set<string>(ROLE_PERMISSIONS.child);
    const areas = visibleNavItems(NAV_ITEMS, child).map((item) => item.area);
    expect(areas).not.toContain('family');
    expect(areas).toContain('shopping');
  });

  test('shows the family area to the family admin', () => {
    const admin = new Set<string>([PERMISSIONS.FAMILY_MEMBERS, PERMISSIONS.PLAN_READ]);
    const areas = visibleNavItems(NAV_ITEMS, admin).map((item) => item.area);
    expect(areas).toEqual(['plan', 'family']);
  });
});
