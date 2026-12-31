import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  INGREDIENT_NAME_MAX_LENGTH,
  isIngredientPicture,
  LOCALES,
  OTHER_CATEGORY,
  isDefaultCategoryKey,
  isUnit,
} from '@sevenbowls/shared';

import {
  DEFAULT_INGREDIENTS,
  DEFAULT_PICTURES,
  defaultPicture,
  pictureForName,
} from './default-ingredients.js';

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

test('the starter set’s pictures: of its entries only, each a picture of the set', () => {
  const keys = new Set(DEFAULT_INGREDIENTS.map((entry) => entry.key));
  for (const [key, picture] of Object.entries(DEFAULT_PICTURES)) {
    assert.ok(keys.has(key), key);
    assert.ok(isIngredientPicture(picture), `${key}: ${picture}`);
  }
  assert.equal(defaultPicture('onion'), 'onion');
  assert.equal(defaultPicture('nutmeg'), null);
  assert.equal(defaultPicture('toString'), null);
});

test('a name brings the picture of its entry, in either language and any case', () => {
  for (const entry of DEFAULT_INGREDIENTS) {
    for (const locale of LOCALES) {
      assert.equal(
        pictureForName(entry.names[locale], locale),
        defaultPicture(entry.key),
        `${locale}: ${entry.names[locale]}`,
      );
    }
  }
  assert.equal(pictureForName('  ÄPFEL ', 'de'), 'apple');
  assert.equal(pictureForName('Onions', 'de'), 'onion');
  assert.equal(pictureForName('zwiebeln', 'en'), 'onion');
  // The family's language first: the vegetable in German, the spice in English.
  assert.equal(pictureForName('Paprika', 'de'), 'bell_pepper');
  assert.equal(pictureForName('Paprika', 'en'), 'chili');
  assert.equal(pictureForName('Kohlrabi', 'de'), null);
});
