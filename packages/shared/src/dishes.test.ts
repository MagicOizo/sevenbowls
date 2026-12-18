import assert from 'node:assert/strict';
import test from 'node:test';

import { DISH_FREQUENCIES, isDishFrequency, isHttpUrl } from './dishes.js';

test('a recipe link is an absolute http(s) URL, nothing else', () => {
  assert.equal(isHttpUrl('https://example.org/rezept/lasagne'), true);
  assert.equal(isHttpUrl('http://kochbuch.fritz.box/suppe'), true);
  assert.equal(isHttpUrl('javascript:alert(1)'), false);
  assert.equal(isHttpUrl('data:text/html,<p>x</p>'), false);
  assert.equal(isHttpUrl('ftp://example.org/x'), false);
  assert.equal(isHttpUrl('example.org/rezept'), false);
  assert.equal(isHttpUrl('https://'), false);
  assert.equal(isHttpUrl(`https://example.org/${'a'.repeat(2000)}`), false);
});

test('frequencies are known by name', () => {
  for (const frequency of DISH_FREQUENCIES) assert.equal(isDishFrequency(frequency), true);
  assert.equal(isDishFrequency('daily'), false);
  assert.equal(isDishFrequency(undefined), false);
});
