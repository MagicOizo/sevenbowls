import assert from 'node:assert/strict';
import test from 'node:test';

import {
  INGREDIENT_PICTURES,
  isIngredientPicture,
  knownIngredientPicture,
} from './ingredient-pictures.js';

test('the picture names: each once, in the form the column allows', () => {
  assert.equal(new Set(INGREDIENT_PICTURES).size, INGREDIENT_PICTURES.length);
  for (const name of INGREDIENT_PICTURES) assert.match(name, /^[a-z_]{1,40}$/);
});

test('isIngredientPicture accepts the names of the set and nothing else', () => {
  for (const name of INGREDIENT_PICTURES) assert.equal(isIngredientPicture(name), true);
  assert.equal(isIngredientPicture('Onion'), false);
  assert.equal(isIngredientPicture('unicorn'), false);
  assert.equal(isIngredientPicture(null), false);
});

test('a stored name the set no longer has reads as no picture', () => {
  assert.equal(knownIngredientPicture('onion'), 'onion');
  assert.equal(knownIngredientPicture('dodo_egg'), null);
  assert.equal(knownIngredientPicture(null), null);
  assert.equal(knownIngredientPicture(undefined), null);
});
