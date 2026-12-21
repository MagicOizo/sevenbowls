import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ADMIN_OIDC_CALLBACK_PATH,
  FAMILY_OIDC_CALLBACK_PATH,
  isOidcIssuer,
  isOidcTestFailure,
  oidcRedirectUri,
} from './index.js';

test('an issuer is an https URL, not its discovery document', () => {
  for (const ok of [
    'https://login.example.com/application/o/sevenbowls/',
    'https://login.example.com',
    'https://login.example.com:9443/realms/home',
  ]) {
    assert.equal(isOidcIssuer(ok), true, ok);
  }
  for (const wrong of [
    'http://login.example.com/',
    'https://login.example.com/.well-known/openid-configuration',
    'https://login.example.com/o/app/.well-known/openid-configuration',
    'https://user:pw@login.example.com/',
    'https://login.example.com/?a=b',
    'https://login.example.com/#x',
    'login.example.com',
    '',
  ]) {
    assert.equal(isOidcIssuer(wrong), false, wrong);
  }
});

test('the redirect URIs come from the public address and one path each', () => {
  assert.equal(
    oidcRedirectUri('https://sevenbowls.example/', ADMIN_OIDC_CALLBACK_PATH),
    'https://sevenbowls.example/admin/api/v1/auth/oidc/callback',
  );
  assert.equal(
    oidcRedirectUri('https://sevenbowls.example', FAMILY_OIDC_CALLBACK_PATH),
    'https://sevenbowls.example/api/v1/auth/oidc/callback',
  );
  assert.ok(ADMIN_OIDC_CALLBACK_PATH.startsWith('/admin/'));
});

test('test failures are recognised', () => {
  assert.equal(isOidcTestFailure('jwks_no_keys'), true);
  assert.equal(isOidcTestFailure('nonsense'), false);
  assert.equal(isOidcTestFailure(null), false);
});
