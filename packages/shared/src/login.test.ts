import assert from 'node:assert/strict';
import test from 'node:test';

import { isLoginCode } from './login.js';

test('isLoginCode takes exactly six digits', () => {
  assert.equal(isLoginCode('012345'), true);
  assert.equal(isLoginCode('12345'), false);
  assert.equal(isLoginCode('1234567'), false);
  assert.equal(isLoginCode('12345a'), false);
  assert.equal(isLoginCode(' 123456'), false);
  assert.equal(isLoginCode('１２３４５６'), false);
  assert.equal(isLoginCode(123456), false);
});
