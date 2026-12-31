import { INGREDIENT_PICTURES } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import { INGREDIENT_PICTURE_URLS, ingredientPictureUrl } from './ingredient-pictures';

describe('ingredient pictures', () => {
  test('every shared picture name has its image, and no image is left over', () => {
    expect(Object.keys(INGREDIENT_PICTURE_URLS).sort()).toEqual([...INGREDIENT_PICTURES].sort());
  });

  test('each picture is a file of its own, never a data URL the policy would block', () => {
    for (const url of Object.values(INGREDIENT_PICTURE_URLS)) expect(url).not.toMatch(/^data:/);
  });

  test('a name the set does not have, or none, gives no address', () => {
    expect(ingredientPictureUrl('onion')).toMatch(/onion/);
    expect(ingredientPictureUrl('dodo_egg')).toBeNull();
    expect(ingredientPictureUrl(null)).toBeNull();
    expect(ingredientPictureUrl(undefined)).toBeNull();
  });
});
