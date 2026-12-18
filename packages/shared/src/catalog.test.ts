import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  DEFAULT_CATEGORIES,
  OTHER_CATEGORY,
  UNIT_KEYS,
  convertibleUnits,
  isCategoryColor,
  isCategoryIcon,
  isDefaultCategoryKey,
  isUnit,
} from './catalog.js';

test('units convert within their dimension, spoons never into millilitres', () => {
  assert.equal(convertibleUnits('g', 'kg'), true);
  assert.equal(convertibleUnits('l', 'ml'), true);
  assert.equal(convertibleUnits('tsp', 'tbsp'), true);
  assert.equal(convertibleUnits('tbsp', 'ml'), false);
  assert.equal(convertibleUnits('g', 'ml'), false);
  assert.equal(convertibleUnits('piece', 'piece'), true);
  assert.equal(convertibleUnits('can', 'jar'), false);
});

test('isUnit knows the units and nothing inherited', () => {
  for (const unit of UNIT_KEYS) assert.equal(isUnit(unit), true);
  assert.equal(isUnit('toString'), false);
  assert.equal(isUnit('G'), false);
});

test('the default categories end with "other" and use known colours and icons', () => {
  assert.equal(DEFAULT_CATEGORIES.at(-1)?.key, OTHER_CATEGORY);
  const keys = DEFAULT_CATEGORIES.map((entry) => entry.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const entry of DEFAULT_CATEGORIES) {
    assert.equal(isCategoryColor(entry.color), true, entry.key);
    assert.equal(isCategoryIcon(entry.icon), true, entry.key);
    assert.equal(isDefaultCategoryKey(entry.key), true);
  }
  assert.equal(isDefaultCategoryKey('aisle'), false);
});

test('colours and icons are listed once each', () => {
  assert.equal(new Set(CATEGORY_COLORS).size, CATEGORY_COLORS.length);
  assert.equal(new Set(CATEGORY_ICONS).size, CATEGORY_ICONS.length);
});
