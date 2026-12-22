import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { SignJWT } from 'jose';
import * as client from 'openid-client';

import { createSigningKeys, signAccessToken, verifyAccessToken } from '../auth/tokens.js';
import {
  type FlowState,
  OIDC_SCOPES,
  beginSignIn,
  createProviderCache,
  finishSignIn,
  signFlowState,
  verifyFlowState,
} from './flow.js';

const keys = createSigningKeys();

const FLOW: FlowState = { config: 'admin', state: 'st', nonce: 'nc', verifier: 'pv' };

const SETTINGS = {
  issuer: 'https://login.example.com/application/o/sevenbowls/',
  clientId: 'sevenbowls',
  clientSecret: 'decrypted-secret',
};

const METADATA: client.ServerMetadata = {
  issuer: SETTINGS.issuer,
  authorization_endpoint: 'https://login.example.com/application/o/authorize/',
  token_endpoint: 'https://login.example.com/application/o/token/',
  jwks_uri: 'https://login.example.com/application/o/sevenbowls/jwks/',
};

const noFetch = async (): Promise<Response> => {
  throw new Error('no network in this test');
};

describe('the flow cookie (Slice 24)', () => {
  test('carries state, nonce and verifier for one configuration', async () => {
    const token = await signFlowState(keys.admin, FLOW);
    assert.deepEqual(await verifyFlowState(keys.admin, token, 'admin'), FLOW);
  });

  test('is nothing without a cookie, with another key or when forged', async () => {
    const token = await signFlowState(keys.admin, FLOW);
    assert.equal(await verifyFlowState(keys.admin, undefined, 'admin'), null);
    assert.equal(await verifyFlowState(keys.family, token, 'admin'), null);
    assert.equal(await verifyFlowState(keys.admin, `${token}x`, 'admin'), null);
  });

  test("carries a member's family and invitation, and a claim of the wrong type is nothing (Slice 26)", async () => {
    const flow: FlowState = {
      config: 'family',
      state: 'st',
      nonce: 'nc',
      verifier: 'pv',
      family: 'fAAAAAAAAAAA',
      invitation: 'iAAAAAAAAAAA',
    };
    const token = await signFlowState(keys.family, flow);
    assert.deepEqual(await verifyFlowState(keys.family, token, 'family'), flow);
    assert.equal(await verifyFlowState(keys.family, token, 'admin'), null);
    const now = Math.floor(Date.now() / 1000);
    const odd = await new SignJWT({
      use: 'oidc-flow',
      cfg: 'family',
      st: 's',
      nc: 'n',
      pv: 'v',
      fam: 7,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('sevenbowls')
      .setAudience('sevenbowls-oidc-flow')
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(keys.family);
    assert.equal(await verifyFlowState(keys.family, odd, 'family'), null);
  });

  test('expires after ten minutes', async () => {
    const past = Math.floor(Date.now() / 1000) - 11 * 60;
    const expired = await new SignJWT({ use: 'oidc-flow', cfg: 'admin', st: 's', nc: 'n', pv: 'v' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('sevenbowls')
      .setAudience('sevenbowls-oidc-flow')
      .setIssuedAt(past)
      .setExpirationTime(past + 10 * 60)
      .sign(keys.admin);
    assert.equal(await verifyFlowState(keys.admin, expired, 'admin'), null);
  });

  test('an access token is no flow state, and a flow state no access token', async () => {
    const access = await signAccessToken(keys, 'admin', { userId: 'u', sessionId: 'n' });
    assert.equal(await verifyFlowState(keys.admin, access, 'admin'), null);
    const flow = await signFlowState(keys.admin, FLOW);
    await assert.rejects(verifyAccessToken(keys, 'admin', flow));
  });
});

describe('the provider cache (Slice 24)', () => {
  function counting(answer: () => Promise<client.Configuration>) {
    const calls: unknown[][] = [];
    const discovery = (async (...args: unknown[]) => {
      calls.push(args);
      return answer();
    }) as unknown as typeof client.discovery;
    return { discovery, calls };
  }

  test('asks the provider once, again after invalidate or for another provider', async () => {
    const configuration = new client.Configuration(METADATA, SETTINGS.clientId, 'x');
    const { discovery, calls } = counting(async () => configuration);
    const cache = createProviderCache({ fetchFor: () => noFetch, discovery });
    assert.equal(await cache.get(SETTINGS), configuration);
    await cache.get(SETTINGS);
    assert.equal(calls.length, 1);
    // Issuer, client ID and the decrypted secret are handed over.
    assert.equal(String(calls[0]?.[0]), SETTINGS.issuer);
    assert.equal(calls[0]?.[1], SETTINGS.clientId);
    assert.equal(calls[0]?.[2], SETTINGS.clientSecret);
    await cache.get({ ...SETTINGS, clientSecret: 'another' });
    assert.equal(calls.length, 2);
    cache.invalidate();
    await cache.get(SETTINGS);
    assert.equal(calls.length, 3);
  });

  test('fetches with the reach of whoever entered the provider, one entry per reach (Slice 27)', async () => {
    const configuration = new client.Configuration(METADATA, SETTINGS.clientId, 'x');
    const { discovery, calls } = counting(async () => configuration);
    const fetches = new Map<string, typeof noFetch>();
    const fetchFor = (reach: string): typeof noFetch => {
      let fetch = fetches.get(reach);
      if (fetch === undefined) {
        fetch = async () => noFetch();
        fetches.set(reach, fetch);
      }
      return fetch;
    };
    const cache = createProviderCache({ fetchFor, discovery });
    await cache.get(SETTINGS);
    await cache.get({ ...SETTINGS, reach: 'family' });
    await cache.get({ ...SETTINGS, reach: 'family' });
    await cache.get({ ...SETTINGS, reach: 'family-private' });
    assert.equal(calls.length, 3);
    const used = calls.map((call) => (call[4] as Record<symbol, unknown>)[client.customFetch]);
    assert.deepEqual(used, [
      fetches.get('operator'),
      fetches.get('family'),
      fetches.get('family-private'),
    ]);
  });

  test('does not remember a failure', async () => {
    let fail = true;
    const configuration = new client.Configuration(METADATA, SETTINGS.clientId, 'x');
    const { discovery, calls } = counting(async () => {
      if (fail) throw new Error('ECONNREFUSED');
      return configuration;
    });
    const cache = createProviderCache({ fetchFor: () => noFetch, discovery });
    await assert.rejects(cache.get(SETTINGS), /ECONNREFUSED/);
    fail = false;
    assert.equal(await cache.get(SETTINGS), configuration);
    assert.equal(calls.length, 2);
  });
});

describe('the way there and back (Slice 24)', () => {
  const configuration = new client.Configuration(METADATA, SETTINGS.clientId, 'x');
  const redirectUri = 'https://sevenbowls.example/admin/api/v1/auth/oidc/callback';

  test('the authorization URL asks for code with PKCE, state, nonce and the minimal scopes', async () => {
    const { url, flow } = await beginSignIn(configuration, 'admin', redirectUri);
    assert.equal(url.origin + url.pathname, METADATA.authorization_endpoint);
    const query = url.searchParams;
    assert.equal(query.get('response_type'), 'code');
    assert.equal(query.get('client_id'), SETTINGS.clientId);
    assert.equal(query.get('redirect_uri'), redirectUri);
    assert.equal(query.get('scope'), OIDC_SCOPES);
    assert.equal(query.get('state'), flow.state);
    assert.equal(query.get('nonce'), flow.nonce);
    assert.equal(query.get('code_challenge_method'), 'S256');
    assert.equal(
      query.get('code_challenge'),
      await client.calculatePKCECodeChallenge(flow.verifier),
    );
    assert.equal(flow.config, 'admin');
  });

  function grantAnswering(claims: Record<string, unknown> | undefined) {
    const calls: unknown[][] = [];
    const grant = (async (...args: unknown[]) => {
      calls.push(args);
      return { claims: () => claims };
    }) as unknown as typeof client.authorizationCodeGrant;
    return { grant, calls };
  }

  test('the exchange checks state, nonce and verifier and reads the identity', async () => {
    const { grant, calls } = grantAnswering({
      iss: SETTINGS.issuer,
      sub: 'abc',
      email: 'Admin@Example.com',
      email_verified: true,
    });
    const currentUrl = new URL(`${redirectUri}?code=c&state=st`);
    const identity = await finishSignIn(configuration, currentUrl, FLOW, grant);
    assert.deepEqual(identity, {
      issuer: SETTINGS.issuer,
      subject: 'abc',
      email: 'Admin@Example.com',
      emailVerified: true,
    });
    assert.equal(calls[0]?.[1], currentUrl);
    assert.deepEqual(calls[0]?.[2], {
      pkceCodeVerifier: 'pv',
      expectedState: 'st',
      expectedNonce: 'nc',
      idTokenExpected: true,
    });
  });

  test('an address is verified only when the provider says exactly true', async () => {
    for (const verified of [undefined, 'true', false]) {
      const { grant } = grantAnswering({ sub: 'abc', email: 'a@b.c', email_verified: verified });
      const identity = await finishSignIn(configuration, new URL(redirectUri), FLOW, grant);
      assert.equal(identity.emailVerified, false);
    }
    const { grant } = grantAnswering({ sub: 'abc', email: '' });
    assert.equal(
      (await finishSignIn(configuration, new URL(redirectUri), FLOW, grant)).email,
      null,
    );
  });

  test('no ID token is a failure', async () => {
    const { grant } = grantAnswering(undefined);
    await assert.rejects(finishSignIn(configuration, new URL(redirectUri), FLOW, grant));
  });
});
