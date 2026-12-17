import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_FAMILY_THEME, FAMILY_THEMES, isFamilyTheme, PRODUCT_NAME } from './index.js';

test('the package exports the product name', () => {
  assert.equal(PRODUCT_NAME, 'Sevenbowls');
});

test('the default theme is one of the themes', () => {
  assert.ok(FAMILY_THEMES.includes(DEFAULT_FAMILY_THEME));
});

test('isFamilyTheme accepts the theme names and nothing else', () => {
  for (const theme of FAMILY_THEMES) assert.equal(isFamilyTheme(theme), true);
  assert.equal(isFamilyTheme('Paprika'), false);
  assert.equal(isFamilyTheme(''), false);
  assert.equal(isFamilyTheme(null), false);
});
