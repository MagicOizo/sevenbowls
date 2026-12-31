import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  INGREDIENT_NAME_MAX_LENGTH,
  LOCALES,
  OTHER_CATEGORY,
  isDefaultCategoryKey,
  isUnit,
} from '@sevenbowls/shared';

import { DEFAULT_INGREDIENTS } from './default-ingredients.js';

test('the starter set: keys once, names once per language and short enough', () => {
  const keys = DEFAULT_INGREDIENTS.map((entry) => entry.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const key of keys) assert.match(key, /^[a-z][a-z_]*$/);
  for (const locale of LOCALES) {
    const names = DEFAULT_INGREDIENTS.map((entry) => entry.names[locale]);
    assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length, locale);
    for (const name of names) {
      assert.equal(name, name.trim(), name);
      assert.ok(name.length >= 1 && name.length <= INGREDIENT_NAME_MAX_LENGTH, name);
    }
  }
});

test('the starter set: default categories other than "other", known units', () => {
  for (const entry of DEFAULT_INGREDIENTS) {
    assert.ok(isDefaultCategoryKey(entry.category), entry.key);
    assert.notEqual(entry.category, OTHER_CATEGORY, entry.key);
    assert.ok(entry.unit === null || isUnit(entry.unit), entry.key);
  }
});
