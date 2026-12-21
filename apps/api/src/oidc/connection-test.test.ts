import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type * as client from 'openid-client';

import type { GuardedFetch } from '../lib/guarded-fetch.js';
import { SafeFetchError } from '../lib/safe-fetch.js';
import { type ConnectionTestDeps, testOidcConnection } from './connection-test.js';

const SETTINGS = {
  issuer: 'https://login.example.com/application/o/sevenbowls/',
  clientId: 'sevenbowls',
  clientSecret: 'decrypted-secret',
};

const AT = new Date('2026-12-21T10:00:00.000Z');

const GOOD_METADATA = {
  issuer: SETTINGS.issuer,
  id_token_signing_alg_values_supported: ['RS256'],
  jwks_uri: 'https://login.example.com/application/o/sevenbowls/jwks/',
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** openid-client's discovery, replaced: records what it was given, answers with this metadata. */
function discoveryAnswering(metadata: object | Error) {
  const calls: unknown[][] = [];
  const discovery = (async (...args: unknown[]) => {
    calls.push(args);
    if (metadata instanceof Error) throw metadata;
    return { serverMetadata: () => metadata };
  }) as unknown as typeof client.discovery;
  return { discovery, calls };
}

function run(
  metadata: object | Error,
  jwks: Response | Error = json({ keys: [{ kty: 'RSA', use: 'sig', n: 'x', e: 'AQAB' }] }),
) {
  const fetched: string[] = [];
  const fetch: GuardedFetch = async (url) => {
    fetched.push(url);
    if (jwks instanceof Error) throw jwks;
    return jwks;
  };
  const { discovery, calls } = discoveryAnswering(metadata);
  const deps: ConnectionTestDeps = { fetch, discovery, now: () => AT };
  return { result: testOidcConnection(SETTINGS, deps), calls, fetched, fetch };
}

describe('the connection test of a sign-in provider', () => {
  test('green with discovery, an asymmetric algorithm and a signing key', async () => {
    const { result, calls, fetched, fetch } = run(GOOD_METADATA);
    assert.deepEqual(await result, {
      at: AT.toISOString(),
      result: 'ok',
      error: null,
      detail: null,
    });
    // Issuer, client ID and the decrypted secret reach openid-client, with our fetch.
    const [server, clientId, secret, auth, options] = calls[0] as [
      URL,
      string,
      string,
      unknown,
      Record<symbol, unknown>,
    ];
    assert.equal(server.href, SETTINGS.issuer);
    assert.equal(clientId, 'sevenbowls');
    assert.equal(secret, 'decrypted-secret');
    assert.equal(auth, undefined);
    assert.equal(Object.getOwnPropertySymbols(options).length, 1);
    assert.equal(options[Object.getOwnPropertySymbols(options)[0]!], fetch);
    assert.deepEqual(fetched, [GOOD_METADATA.jwks_uri]);
  });

  test('discovery fails: the cause in the detail', async () => {
    const error = new Error('something went wrong', {
      cause: new SafeFetchError('network', 'login.example.com', 'ENOTFOUND'),
    });
    const status = await run(error).result;
    assert.equal(status.result, 'error');
    assert.equal(status.error, 'discovery_failed');
    assert.match(status.detail ?? '', /ENOTFOUND/);
  });

  test('an address the guard refuses is named as such', async () => {
    const error = new Error('fetch failed', {
      cause: new SafeFetchError('address', '127.0.0.1', 'literal'),
    });
    assert.equal((await run(error).result).error, 'address_blocked');
  });

  test('only a shared-secret algorithm, or none named: red', async () => {
    const hs = await run({ ...GOOD_METADATA, id_token_signing_alg_values_supported: ['HS256'] })
      .result;
    assert.equal(hs.error, 'no_asymmetric_alg');
    assert.equal(hs.detail, 'HS256');
    const none = await run({ ...GOOD_METADATA, id_token_signing_alg_values_supported: undefined })
      .result;
    assert.equal(none.error, 'no_asymmetric_alg');
  });

  test('EdDSA and ES256 count as asymmetric', async () => {
    for (const alg of ['EdDSA', 'ES256', 'PS512']) {
      const status = await run({ ...GOOD_METADATA, id_token_signing_alg_values_supported: [alg] })
        .result;
      assert.equal(status.result, 'ok', alg);
    }
  });

  test('no key set, or one over plain http', async () => {
    const without: Partial<typeof GOOD_METADATA> = { ...GOOD_METADATA };
    delete without.jwks_uri;
    assert.equal((await run(without).result).error, 'no_jwks_uri');
    assert.equal(
      (await run({ ...GOOD_METADATA, jwks_uri: 'http://login.example.com/jwks' }).result).error,
      'no_jwks_uri',
    );
  });

  test('the key set does not answer', async () => {
    const missing = await run(GOOD_METADATA, json({}, 404)).result;
    assert.equal(missing.error, 'jwks_unreachable');
    assert.equal(missing.detail, 'HTTP 404');
    const down = await run(GOOD_METADATA, new SafeFetchError('timeout', 'login.example.com'))
      .result;
    assert.equal(down.error, 'jwks_unreachable');
  });

  test('a key set without a usable signing key', async () => {
    for (const keys of [
      [],
      [{ kty: 'oct', k: 'secret' }],
      [{ kty: 'RSA', use: 'enc' }],
      'nonsense',
    ]) {
      const status = await run(GOOD_METADATA, json({ keys })).result;
      assert.equal(status.error, 'jwks_no_keys', JSON.stringify(keys));
    }
  });
});
