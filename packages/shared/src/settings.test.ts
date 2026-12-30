import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LEGAL_PAGES,
  LOCALES,
  MAIL_DEFAULT_PORT,
  MAIL_SECURITY,
  SETTING_KEYS,
  isSettingKey,
  legalSettingKey,
  pickLegal,
} from './index.js';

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

test('every page, language and field names one of the legal keys', () => {
  const keys = LEGAL_PAGES.flatMap((page) =>
    LOCALES.flatMap((locale) => [
      legalSettingKey(page, locale, 'Url'),
      legalSettingKey(page, locale, 'Text'),
    ]),
  );
  assert.equal(new Set(keys).size, 8);
  for (const key of keys) assert.equal(isSettingKey(key), true, key);
  assert.deepEqual(SETTING_KEYS.filter((key) => key.startsWith('legal.')).sort(), [...keys].sort());
});

test('pickLegal: the language asked for, else the other, else nothing', () => {
  const de = { kind: 'text' as const, text: 'Impressum', updatedAt: '2026-12-30T12:00:00.000Z' };
  const en = { kind: 'url' as const, url: 'https://example.com/imprint' };
  assert.deepEqual(pickLegal({ de, en }, 'en'), { ...en, locale: 'en' });
  assert.deepEqual(pickLegal({ de, en }, 'de'), { ...de, locale: 'de' });
  assert.deepEqual(pickLegal({ de }, 'en'), { ...de, locale: 'de' });
  assert.deepEqual(pickLegal({ en }, 'de'), { ...en, locale: 'en' });
  assert.equal(pickLegal({}, 'de'), null);
});
