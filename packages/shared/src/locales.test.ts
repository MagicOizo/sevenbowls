import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_LOCALE, isLocale, LOCALES } from './locales.js';

test('German is the default language and one of the languages', () => {
  assert.equal(DEFAULT_LOCALE, 'de');
  assert.ok(LOCALES.includes(DEFAULT_LOCALE));
});

test('isLocale accepts the language codes and nothing else', () => {
  for (const locale of LOCALES) assert.equal(isLocale(locale), true);
  assert.equal(isLocale('DE'), false);
  assert.equal(isLocale('de-DE'), false);
  assert.equal(isLocale(''), false);
  assert.equal(isLocale(undefined), false);
});
