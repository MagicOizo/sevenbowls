import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES, SETTING_KEYS, type SettingKey } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';
import {
  SETTINGS,
  fallbackOf,
  isReadonlyKey,
  isSecretKey,
  parseStoredValue,
  validateIncoming,
} from './registry.js';

/** The code of the ApiError `fn` throws. */
function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) return error.code;
    throw error;
  }
  return undefined;
}

describe('settings registry', () => {
  test('defines exactly the keys of the shared list', () => {
    assert.deepEqual(Object.keys(SETTINGS).sort(), [...SETTING_KEYS].sort());
  });

  test('the defaults: mail off, STARTTLS on 587, sender name Sevenbowls', () => {
    assert.equal(fallbackOf('mail.enabled'), false);
    assert.equal(fallbackOf('mail.security'), 'starttls');
    assert.equal(fallbackOf('mail.port'), 587);
    assert.equal(fallbackOf('mail.fromName'), 'Sevenbowls');
    assert.equal(fallbackOf('mail.fromAddress'), null);
  });

  test('the passwords are the secrets; the status is read-only', () => {
    assert.deepEqual(
      SETTING_KEYS.filter((key) => isSecretKey(key)),
      ['mail.password', 'oidc.adminClientSecret', 'oidc.familyClientSecret'],
    );
    assert.ok(isReadonlyKey('mail.lastSendResult'));
    assert.ok(!isReadonlyKey('mail.host'));
    for (const name of ['admin', 'family']) {
      for (const key of ['At', 'Result', 'Error', 'Detail']) {
        assert.ok(isReadonlyKey(`oidc.${name}LastTest${key}` as SettingKey));
      }
      assert.equal(fallbackOf(`oidc.${name}Enabled` as SettingKey), false);
    }
  });

  test('a sign-in provider: an https issuer, not the discovery document', () => {
    const issuer = 'https://login.example.com/application/o/sevenbowls/';
    assert.deepEqual(validateIncoming('oidc.adminIssuer', ` ${issuer} `), [
      'oidc.adminIssuer',
      issuer,
    ]);
    for (const wrong of [
      'http://login.example.com/',
      'https://login.example.com/o/app/.well-known/openid-configuration',
      'login.example.com',
    ]) {
      assert.equal(
        codeOf(() => validateIncoming('oidc.adminIssuer', wrong)),
        ERROR_CODES.SETTING_INVALID,
      );
    }
    assert.equal(
      codeOf(() => validateIncoming('oidc.adminButtonLabel', 'x'.repeat(51))),
      ERROR_CODES.SETTING_INVALID,
    );
    assert.equal(
      codeOf(() => validateIncoming('oidc.adminLastTestResult', 'ok')),
      ERROR_CODES.SETTING_READONLY,
    );
  });

  test('stored text becomes the typed value; a broken row falls back', () => {
    assert.equal(parseStoredValue('mail.enabled', 'true'), true);
    assert.equal(parseStoredValue('mail.port', '465'), 465);
    assert.equal(parseStoredValue('mail.port', 'abc'), 587);
    assert.equal(parseStoredValue('mail.security', 'tls'), 'tls');
    assert.equal(parseStoredValue('mail.security', 'none'), 'starttls');
    assert.equal(parseStoredValue('mail.host', null), null);
  });
});

describe('validateIncoming', () => {
  test('takes well-formed values', () => {
    assert.deepEqual(validateIncoming('mail.enabled', true), ['mail.enabled', true]);
    assert.deepEqual(validateIncoming('mail.port', 465), ['mail.port', 465]);
    assert.deepEqual(validateIncoming('mail.security', 'tls'), ['mail.security', 'tls']);
    assert.deepEqual(validateIncoming('mail.host', ' smtp.example.com '), [
      'mail.host',
      'smtp.example.com',
    ]);
    assert.deepEqual(validateIncoming('mail.fromAddress', 'bot@example.com'), [
      'mail.fromAddress',
      'bot@example.com',
    ]);
  });

  test('null and an empty string clear', () => {
    assert.deepEqual(validateIncoming('mail.host', null), ['mail.host', null]);
    assert.deepEqual(validateIncoming('mail.host', '  '), ['mail.host', null]);
    assert.deepEqual(validateIncoming('mail.password', ''), ['mail.password', null]);
  });

  test('a password keeps its spaces', () => {
    assert.deepEqual(validateIncoming('mail.password', ' pw '), ['mail.password', ' pw ']);
  });

  test('an unknown or a read-only key is refused with its own code', () => {
    assert.equal(
      codeOf(() => validateIncoming('mail.nope', 1)),
      ERROR_CODES.SETTING_UNKNOWN,
    );
    assert.equal(
      codeOf(() => validateIncoming('mail.lastSendResult', 'ok')),
      ERROR_CODES.SETTING_READONLY,
    );
  });

  test('values of the wrong shape are refused', () => {
    const invalid: Array<[string, unknown]> = [
      ['mail.enabled', 'yes'],
      ['mail.port', 0],
      ['mail.port', 70000],
      ['mail.port', 25.5],
      ['mail.security', 'none'],
      ['mail.host', 'smtp://example.com'],
      ['mail.fromAddress', 'not an address'],
      ['mail.fromName', 'x'.repeat(101)],
      ['mail.password', 42],
    ];
    for (const [key, value] of invalid) {
      assert.equal(
        codeOf(() => validateIncoming(key, value)),
        ERROR_CODES.SETTING_INVALID,
        key,
      );
    }
  });

  test('control characters are refused, also in the password (header and SMTP injection)', () => {
    for (const [key, value] of [
      ['mail.fromName', 'Sevenbowls\r\nBcc: victim@example.com'],
      ['mail.user', 'user\n'],
      ['mail.password', 'pw\r\nRSET'],
    ] as const) {
      assert.equal(
        codeOf(() => validateIncoming(key, value)),
        ERROR_CODES.SETTING_INVALID,
        key,
      );
    }
  });
});

describe('validateIncoming: legal pages', () => {
  test('Markdown keeps its lines, normalises CRLF and drops trailing space', () => {
    assert.deepEqual(validateIncoming('legal.imprintDeText', '# Impressum\r\n\n\tName  \n\n'), [
      'legal.imprintDeText',
      '# Impressum\n\n\tName',
    ]);
    assert.deepEqual(validateIncoming('legal.imprintDeText', ' \n '), [
      'legal.imprintDeText',
      null,
    ]);
  });

  test('Markdown refuses other control characters and overlong text', () => {
    assert.equal(
      codeOf(() => validateIncoming('legal.privacyEnText', 'a\u0000b')),
      ERROR_CODES.SETTING_INVALID,
    );
    assert.equal(
      codeOf(() => validateIncoming('legal.privacyEnText', 'x'.repeat(40_001))),
      ERROR_CODES.SETTING_INVALID,
    );
    assert.deepEqual(
      validateIncoming('legal.privacyEnText', 'ü'.repeat(40_000))[0],
      'legal.privacyEnText',
    );
  });

  test('a link must be an absolute http(s) URL', () => {
    assert.deepEqual(validateIncoming('legal.imprintEnUrl', 'https://example.com/imprint'), [
      'legal.imprintEnUrl',
      'https://example.com/imprint',
    ]);
    for (const bad of ['javascript:alert(1)', '/impressum', 'example.com', 'ftp://example.com']) {
      assert.equal(
        codeOf(() => validateIncoming('legal.imprintEnUrl', bad)),
        ERROR_CODES.SETTING_INVALID,
        bad,
      );
    }
  });
});
