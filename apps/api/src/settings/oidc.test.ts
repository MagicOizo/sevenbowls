import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES, type SettingKey, type SettingValue } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';
import type { StoredFamilyProvider } from '../oidc/family-providers.js';
import { type ResolvedSettings, SETTING_KEYS, fallbackOf } from './registry.js';
import {
  assertOidcConfigurations,
  familyOidcProvider,
  localSignInState,
  missingOidcFields,
  ownOidcProvider,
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

const FAMILY = {
  'oidc.familyIssuer': 'https://login.example.com/o/families/',
  'oidc.familyClientId': 'sevenbowls-families',
  'oidc.familyClientSecret': 'family-secret',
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

  test('the redirect URI from the address of each world', () => {
    const views = oidcViews(settingsWith({}), {
      admin: 'https://admin.sevenbowls.example',
      family: 'https://sevenbowls.example',
    });
    assert.equal(
      views.admin.redirectUri,
      'https://admin.sevenbowls.example/admin/api/v1/auth/oidc/callback',
    );
    assert.equal(views.family.redirectUri, 'https://sevenbowls.example/api/v1/auth/oidc/callback');
    assert.equal(views.admin.lastTest, null);
  });

  test("the families' central provider is a configuration of its own", () => {
    // Complete for admins says nothing about families, and the other way round.
    assert.deepEqual(missingOidcFields(settingsWith(COMPLETE), 'family'), [
      'issuer',
      'clientId',
      'clientSecret',
    ]);
    assert.throws(
      () => assertOidcConfigurations(settingsWith({ ...COMPLETE, 'oidc.familyEnabled': true })),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.deepEqual(error.details, {
          config: 'family',
          missing: 'issuer,clientId,clientSecret',
        });
        return true;
      },
    );
    assert.deepEqual(
      voidedOidcStatus(settingsWith(FAMILY), new Map([['oidc.familyClientId', 'other']])),
      STATUS_KEYS.map((key) => key.replace('admin', 'family')),
    );
    const views = oidcViews(settingsWith({}), {
      admin: 'https://sevenbowls.example/',
      family: 'https://sevenbowls.example/',
    });
    assert.equal(views.family.redirectUri, 'https://sevenbowls.example/api/v1/auth/oidc/callback');
  });

  test('which provider a family gets besides code and passkey', () => {
    const on = settingsWith({ ...FAMILY, 'oidc.familyEnabled': true });
    assert.deepEqual(familyOidcProvider(on, 'central', null), {
      issuer: FAMILY['oidc.familyIssuer'],
      clientId: FAMILY['oidc.familyClientId'],
      clientSecret: FAMILY['oidc.familyClientSecret'],
      label: null,
    });
    assert.equal(
      familyOidcProvider(settingsWith({ ...on, 'oidc.familyButtonLabel': 'Home' }), 'central', null)
        ?.label,
      'Home',
    );
    assert.equal(familyOidcProvider(on, 'local', null), null);
    // Switched off, or only the admins' provider on: none.
    assert.equal(familyOidcProvider(settingsWith(FAMILY), 'central', null), null);
    assert.equal(
      familyOidcProvider(settingsWith({ ...COMPLETE, 'oidc.adminEnabled': true }), 'central', null),
      null,
    );
  });

  test("a family's own provider: complete and tested to be chosen, complete while in use (Slice 27)", () => {
    const own: StoredFamilyProvider = {
      issuer: 'https://id.family.example/',
      clientId: 'kitchen',
      clientSecret: 'secret',
      secretUnreadable: false,
      buttonLabel: null,
      lastTest: { at: '2026-12-22T10:00:00.000Z', result: 'ok', error: null, detail: null },
    };
    const none = settingsWith({});
    assert.deepEqual(familyOidcProvider(none, 'oidc', own), {
      issuer: own.issuer,
      clientId: own.clientId,
      clientSecret: own.clientSecret,
      label: null,
      reach: 'family',
    });
    // Private networks only by the server admin's setting.
    assert.equal(
      familyOidcProvider(settingsWith({ 'oidc.familyPrivateNetworks': true }), 'oidc', own)?.reach,
      'family-private',
    );
    // The central provider does not stand in for the own one, nor the other way round.
    const centralOn = settingsWith({ ...FAMILY, 'oidc.familyEnabled': true });
    assert.equal(familyOidcProvider(centralOn, 'oidc', null), null);
    assert.equal(familyOidcProvider(none, 'central', own), null);
    assert.equal(familyOidcProvider(none, 'local', own), null);

    const red = { ...own, lastTest: { ...own.lastTest!, result: 'error' as const } };
    const untested = { ...own, lastTest: null };
    // Choosing it needs a green test; a family on it keeps its button after a red one.
    assert.equal(ownOidcProvider(none, untested, { tested: true }), null);
    assert.equal(ownOidcProvider(none, red, { tested: true }), null);
    assert.notEqual(ownOidcProvider(none, own, { tested: true }), null);
    assert.notEqual(familyOidcProvider(none, 'oidc', red), null);
    // Incomplete or an unreadable secret: no way in at all.
    assert.equal(familyOidcProvider(none, 'oidc', { ...own, clientId: null }), null);
    assert.equal(
      familyOidcProvider(none, 'oidc', { ...own, clientSecret: null, secretUnreadable: true }),
      null,
    );
    assert.equal(
      familyOidcProvider(none, 'oidc', { ...own, buttonLabel: 'Our login' })?.label,
      'Our login',
    );
  });

  test('code and passkey: open without a provider, closable only after a green test (Slice 28)', () => {
    const own: StoredFamilyProvider = {
      issuer: 'https://id.family.example/',
      clientId: 'kitchen',
      clientSecret: 'secret',
      secretUnreadable: false,
      buttonLabel: null,
      lastTest: { at: '2026-12-22T10:00:00.000Z', result: 'ok', error: null, detail: null },
    };
    const green = { at: '2026-12-23T10:00:00.000Z', result: 'ok', error: null, detail: null };
    const central = settingsWith({
      ...FAMILY,
      'oidc.familyEnabled': true,
      'oidc.familyLastTestAt': green.at,
      'oidc.familyLastTestResult': 'ok',
    });
    const closed = (signInMethod: 'central' | 'oidc' | 'local') => ({
      signInMethod,
      localSignInClosed: true,
    });

    assert.deepEqual(localSignInState(central, closed('central'), null), {
      closed: true,
      open: false,
      closable: true,
    });
    // Open as stored: open, and closable all the same.
    assert.deepEqual(
      localSignInState(central, { signInMethod: 'central', localSignInClosed: false }, null),
      { closed: false, open: true, closable: true },
    );
    // The central provider switched off by the server admin: open again by itself.
    const off = settingsWith({ ...FAMILY, 'oidc.familyLastTestResult': 'ok' });
    assert.deepEqual(localSignInState(off, closed('central'), null), {
      closed: true,
      open: true,
      closable: false,
    });
    // No test yet, or a red one: a provider, but not closable; once closed it stays closed.
    const untested = settingsWith({ ...FAMILY, 'oidc.familyEnabled': true });
    assert.deepEqual(localSignInState(untested, closed('central'), null), {
      closed: true,
      open: false,
      closable: false,
    });
    // `local` never closes.
    assert.deepEqual(localSignInState(central, closed('local'), null), {
      closed: true,
      open: true,
      closable: false,
    });
    // The own provider: its own test counts, not the central one's.
    assert.equal(localSignInState(settingsWith({}), closed('oidc'), own).closable, true);
    assert.equal(
      localSignInState(central, closed('oidc'), {
        ...own,
        lastTest: { ...own.lastTest!, result: 'error' },
      }).closable,
      false,
    );
    assert.equal(localSignInState(central, closed('oidc'), null).open, true);
  });
});
