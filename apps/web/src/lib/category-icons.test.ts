import { CATEGORY_ICONS } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import { CATEGORY_ICON_DEFINITIONS } from './category-icons';

describe('category icons', () => {
  test('every shared icon name has the Font Awesome icon of that name', () => {
    expect(Object.keys(CATEGORY_ICON_DEFINITIONS).sort()).toEqual([...CATEGORY_ICONS].sort());
    for (const name of CATEGORY_ICONS) {
      expect(CATEGORY_ICON_DEFINITIONS[name].iconName).toBe(name);
    }
  });
});
