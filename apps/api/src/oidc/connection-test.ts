import type { OidcTestFailure, OidcTestStatus } from '@sevenbowls/shared';
import * as client from 'openid-client';

import type { GuardedFetch } from '../lib/guarded-fetch.js';
import { SafeFetchError } from '../lib/safe-fetch.js';

/**
 * "Test the connection" for a sign-in provider (package OIDC, Slice 23; after
 * eunomia's oidc-blueprint.md, finding 1). Discovery alone is not enough: a
 * provider without a signing certificate answers it cleanly and then signs
 * with a shared secret that cannot be verified. So the test looks three times:
 *  1. discovery, never from a cache — a cached answer would confirm an old success;
 *  2. an asymmetric signing algorithm among those the provider names;
 *  3. at least one signing key at its `jwks_uri`, fetched here.
 * A red result is an answer, not an error: the caller stores and shows it.
 */

/** What the test needs; `discovery` is openid-client's, replaced in tests. */
export interface ConnectionTestDeps {
  fetch: GuardedFetch;
  discovery?: typeof client.discovery;
  now?: () => Date;
}

export interface ProviderSettings {
  issuer: string;
  clientId: string;
  /** Decrypted; it is handed to openid-client and goes nowhere else. */
  clientSecret: string;
}

/** Signing algorithms a client can verify with a public key. */
const ASYMMETRIC = /^(RS|PS|ES)(256|384|512)$|^ES256K$|^EdDSA$|^Ed(25519|448)$/;

/** Key types that carry a public key. */
const KEY_TYPES = new Set(['RSA', 'EC', 'OKP']);

/** The words of a failure for the detail line, clipped to what the setting stores. */
function detailOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    // The fetch's own words are the useful ones; openid-client wraps them in
    // a generic "something went wrong".
    if (current instanceof SafeFetchError) {
      parts.splice(0, parts.length, `${current.host}: ${current.message}`);
      break;
    }
    parts.push(current.message);
    current = current.cause;
  }
  const text = parts.filter((part) => part !== '').join(' — ') || String(error);
  return text.length > 1000 ? `${text.slice(0, 999)}…` : text;
}

/** The guard's own refusal, wherever in the chain openid-client put it. */
function blockedAddress(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current instanceof SafeFetchError) return current.reason === 'address';
    current = current.cause;
  }
  return false;
}

export async function testOidcConnection(
  settings: ProviderSettings,
  deps: ConnectionTestDeps,
): Promise<OidcTestStatus> {
  const now = deps.now ?? (() => new Date());
  const discovery = deps.discovery ?? client.discovery;
  const failed = (error: OidcTestFailure, detail: string | null): OidcTestStatus => ({
    at: now().toISOString(),
    result: 'error',
    error,
    detail,
  });

  let metadata: client.ServerMetadata;
  try {
    const configuration = await discovery(
      new URL(settings.issuer),
      settings.clientId,
      // A string here is the client secret (client_secret_post).
      settings.clientSecret,
      undefined,
      { [client.customFetch]: deps.fetch, timeout: 10 },
    );
    metadata = configuration.serverMetadata();
  } catch (error) {
    return failed(blockedAddress(error) ? 'address_blocked' : 'discovery_failed', detailOf(error));
  }

  const algorithms = metadata.id_token_signing_alg_values_supported;
  if (!algorithms?.some((alg) => ASYMMETRIC.test(alg))) {
    return failed('no_asymmetric_alg', algorithms ? algorithms.join(', ') : null);
  }

  const jwksUri = metadata.jwks_uri;
  if (!jwksUri || !jwksUri.startsWith('https://')) {
    return failed('no_jwks_uri', jwksUri ?? null);
  }
  let keys: unknown;
  try {
    const response = await deps.fetch(jwksUri, {
      method: 'GET',
      headers: { accept: 'application/json, application/jwk-set+json' },
    });
    if (!response.ok) return failed('jwks_unreachable', `HTTP ${response.status}`);
    keys = ((await response.json()) as { keys?: unknown }).keys;
  } catch (error) {
    return failed(blockedAddress(error) ? 'address_blocked' : 'jwks_unreachable', detailOf(error));
  }
  const signing = Array.isArray(keys)
    ? keys.filter((key: unknown): boolean => {
        if (typeof key !== 'object' || key === null) return false;
        const { kty, use } = key as { kty?: unknown; use?: unknown };
        return (
          typeof kty === 'string' && KEY_TYPES.has(kty) && (use === undefined || use === 'sig')
        );
      })
    : [];
  if (signing.length === 0) return failed('jwks_no_keys', null);

  return { at: now().toISOString(), result: 'ok', error: null, detail: null };
}
