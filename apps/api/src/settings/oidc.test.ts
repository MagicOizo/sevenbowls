import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES, type SettingKey, type SettingValue } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';
import { type ResolvedSettings, SETTING_KEYS, fallbackOf } from './registry.js';
import {
  assertOidcConfigurations,
  missingOidcFields,
  oidcTestStatusFrom,
  oidcViews,
  voidedOidcStatus,
} from './oidc.js';

/** Every setting at its default, with some set. */
function settingsWith(values: Partial<Record<SettingKey, SettingValue>>): ResolvedSettings {
  const all: Record<string, SettingValue> = {};
  for (const key of SETTING_KEYS) all[key] = fallbackOf(key);
  return { ...all, ...values } as ResolvedSettings;
}

const COMPLETE = {
  'oidc.adminIssuer': 'https://login.example.com/o/app/',
  'oidc.adminClientId': 'sevenbowls',
  'oidc.adminClientSecret': 'secret',
} as const;

const STATUS_KEYS = [
  'oidc.adminLastTestAt',
  'oidc.adminLastTestResult',
  'oidc.adminLastTestError',
  'oidc.adminLastTestDetail',
];

describe('the sign-in provider in the system settings', () => {
  test('names what is missing', () => {
    assert.deepEqual(missingOidcFields(settingsWith({}), 'admin'), [
      'issuer',
      'clientId',
      'clientSecret',
    ]);
    assert.deepEqual(
      missingOidcFields(settingsWith({ ...COMPLETE, 'oidc.adminClientSecret': null }), 'admin'),
      ['clientSecret'],
    );
    assert.deepEqual(missingOidcFields(settingsWith(COMPLETE), 'admin'), []);
  });

  test('switched on only when complete', () => {
    assert.doesNotThrow(() => assertOidcConfigurations(settingsWith({})));
    assert.doesNotThrow(() =>
      assertOidcConfigurations(settingsWith({ ...COMPLETE, 'oidc.adminEnabled': true })),
    );
    assert.throws(
      () =>
        assertOidcConfigurations(
          settingsWith({
            'oidc.adminEnabled': true,
            'oidc.adminIssuer': COMPLETE['oidc.adminIssuer'],
          }),
        ),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.httpStatus, 400);
        assert.equal(error.code, ERROR_CODES.OIDC_CONFIG_INCOMPLETE);
        assert.deepEqual(error.details, { config: 'admin', missing: 'clientId,clientSecret' });
        return true;
      },
    );
  });

  test('a new provider voids the last test; label and switch do not', () => {
    const before = settingsWith(COMPLETE);
    const voids = (updates: Array<[SettingKey, SettingValue]>) =>
      voidedOidcStatus(before, new Map(updates));
    assert.deepEqual(voids([['oidc.adminIssuer', 'https://other.example.com/']]), STATUS_KEYS);
    assert.deepEqual(voids([['oidc.adminClientId', 'other']]), STATUS_KEYS);
    assert.deepEqual(voids([['oidc.adminClientSecret', 'secret']]), STATUS_KEYS);
    assert.deepEqual(voids([['oidc.adminClientSecret', null]]), STATUS_KEYS);
    assert.deepEqual(voids([['oidc.adminIssuer', COMPLETE['oidc.adminIssuer']]]), []);
    assert.deepEqual(voids([['oidc.adminButtonLabel', 'Home login']]), []);
    assert.deepEqual(voids([['oidc.adminEnabled', true]]), []);
  });

  test('the last test as stored; a broken row reads as none', () => {
    const stored = {
      'oidc.adminLastTestAt': '2026-12-21T10:00:00.000Z',
      'oidc.adminLastTestResult': 'error',
      'oidc.adminLastTestError': 'jwks_no_keys',
      'oidc.adminLastTestDetail': 'none',
    } as const;
    assert.deepEqual(oidcTestStatusFrom(settingsWith(stored), 'admin'), {
      at: '2026-12-21T10:00:00.000Z',
      result: 'error',
      error: 'jwks_no_keys',
      detail: 'none',
    });
    assert.equal(
      oidcTestStatusFrom(settingsWith({ ...stored, 'oidc.adminLastTestResult': 'maybe' }), 'admin'),
      null,
    );
    assert.equal(
      oidcTestStatusFrom(settingsWith({ ...stored, 'oidc.adminLastTestError': 'odd' }), 'admin')
        ?.error,
      null,
    );
  });

  test('the redirect URI from the public address', () => {
    const views = oidcViews(settingsWith({}), 'https://sevenbowls.example');
    assert.equal(
      views.admin.redirectUri,
      'https://sevenbowls.example/admin/api/v1/auth/oidc/callback',
    );
    assert.equal(views.admin.lastTest, null);
  });
});
