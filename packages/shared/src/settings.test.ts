import assert from 'node:assert/strict';
import test from 'node:test';

import { MAIL_DEFAULT_PORT, MAIL_SECURITY, SETTING_KEYS, isSettingKey } from './index.js';

test('the setting keys are unique and recognised', () => {
  assert.equal(new Set(SETTING_KEYS).size, SETTING_KEYS.length);
  for (const key of SETTING_KEYS) assert.equal(isSettingKey(key), true);
  assert.equal(isSettingKey('mail.nope'), false);
  assert.equal(isSettingKey(42), false);
});

test('only encrypted modes, each with its usual port', () => {
  assert.deepEqual([...MAIL_SECURITY], ['tls', 'starttls']);
  assert.deepEqual(MAIL_DEFAULT_PORT, { tls: 465, starttls: 587 });
});
