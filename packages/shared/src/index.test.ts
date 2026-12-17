import assert from 'node:assert/strict';
import test from 'node:test';

import { PRODUCT_NAME } from './index.js';

test('the package exports the product name', () => {
  assert.equal(PRODUCT_NAME, 'Hestia');
});
