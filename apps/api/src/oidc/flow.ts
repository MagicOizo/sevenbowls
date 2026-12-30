import { isLocale, type Locale, type OidcConfigName } from '@sevenbowls/shared';
import { SignJWT, jwtVerify } from 'jose';
import * as client from 'openid-client';

import type { GuardedFetch } from '../lib/guarded-fetch.js';
import type { ProviderSettings } from './connection-test.js';

/**
 * The sign-in flow through a provider (package OIDC, Slice 24; eunomia's
 * oidc-blueprint.md §2): authorization code with PKCE, state and nonce.
 * Shared by the admin routes and the families' (Slice 26).
 */

/** The scopes asked for: `email` links the first time, `profile` puts it into the ID token at some providers. */
export const OIDC_SCOPES = 'openid profile email';

/** How long a flow may take from the button to the way back. */
export const FLOW_TTL_SECONDS = 10 * 60;

const FLOW_ISSUER = 'sevenbowls';
const FLOW_AUDIENCE = 'sevenbowls-oidc-flow';
const FLOW_USE = 'oidc-flow';
const ALGORITHM = 'HS256';

/** What the flow cookie carries from the start to the callback. */
export interface FlowState {
  config: OidcConfigName;
  state: string;
  nonce: string;
  verifier: string;
  /** The family a member signs in to (Slice 26); absent for admins. */
  family?: string;
  /** The invitation taken to the provider, by ID, never its token (Slice 26). */
  invitation?: string;
  /**
   * The terms of use agreed to on the invitation page (Slice 38): version,
   * language, and the moment (ms) — recorded when the provider sends back.
   */
  terms?: { version: number; locale: Locale; at: number };
}

/**
 * Signs the flow state: a short-lived JWT in a cookie instead of a table, so
 * nothing needs cleaning up. Signed with the world's key, but with its own
 * audience and `use` claim, so an access token never verifies as a flow
 * state, nor the other way round.
 */
export async function signFlowState(key: Uint8Array, flow: FlowState): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    use: FLOW_USE,
    cfg: flow.config,
    st: flow.state,
    nc: flow.nonce,
    pv: flow.verifier,
    ...(flow.family !== undefined ? { fam: flow.family } : {}),
    ...(flow.invitation !== undefined ? { inv: flow.invitation } : {}),
    ...(flow.terms !== undefined
      ? { tv: flow.terms.version, tl: flow.terms.locale, ta: flow.terms.at }
      : {}),
  })
    .setProtectedHeader({ alg: ALGORITHM })
    .setIssuer(FLOW_ISSUER)
    .setAudience(FLOW_AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + FLOW_TTL_SECONDS)
    .sign(key);
}

/** The flow state of a cookie, or null when it is missing, expired, forged or for another configuration. */
export async function verifyFlowState(
  key: Uint8Array,
  token: string | undefined,
  config: OidcConfigName,
): Promise<FlowState | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: FLOW_ISSUER,
      audience: FLOW_AUDIENCE,
      algorithms: [ALGORITHM],
    });
    const { use, cfg, st, nc, pv, fam, inv, tv, tl, ta } = payload;
    if (use !== FLOW_USE || cfg !== config) return null;
    if (typeof st !== 'string' || typeof nc !== 'string' || typeof pv !== 'string') return null;
    if (fam !== undefined && typeof fam !== 'string') return null;
    if (inv !== undefined && typeof inv !== 'string') return null;
    const terms =
      typeof tv === 'number' && isLocale(tl) && typeof ta === 'number'
        ? { version: tv, locale: tl, at: ta }
        : undefined;
    if (terms === undefined && (tv !== undefined || tl !== undefined || ta !== undefined)) {
      return null;
    }
    return {
      config,
      state: st,
      nonce: nc,
      verifier: pv,
      ...(fam !== undefined ? { family: fam } : {}),
      ...(inv !== undefined ? { invitation: inv } : {}),
      ...(terms !== undefined ? { terms } : {}),
    };
  } catch {
    return null;
  }
}

/** openid-client's functions the flow uses; replaced in tests (the library is mocked, not our code). */
export interface OidcLibrary {
  discovery: typeof client.discovery;
  authorizationCodeGrant: typeof client.authorizationCodeGrant;
}

/**
 * Which networks a provider's fetch may reach, by who entered it (Slice 27):
 * a server admin's (`operator`) reach private networks always; a family's own
 * only when the setting `oidc.familyPrivateNetworks` is on
 * (`family-private`), otherwise public addresses only (`family`).
 */
export type ProviderReach = 'operator' | 'family' | 'family-private';

/** A provider as the cache looks it up; without `reach`, an operator's. */
export interface CachedProviderSettings extends ProviderSettings {
  reach?: ProviderReach;
}

/**
 * The providers' discovery documents for the sign-in route. Cached — every
 * click on the button would otherwise ask the provider first — but never for
 * the connection test, and thrown away whenever the settings are saved, so a
 * corrected issuer counts at once. A failed discovery is not remembered: a
 * short outage must not stay broken until someone saves the form again.
 */
export interface ProviderCache {
  get(settings: CachedProviderSettings): Promise<client.Configuration>;
  invalidate(): void;
}

export function createProviderCache(deps: {
  fetchFor: (reach: ProviderReach) => GuardedFetch;
  discovery?: OidcLibrary['discovery'];
}): ProviderCache {
  const discovery = deps.discovery ?? client.discovery;
  const entries = new Map<string, Promise<client.Configuration>>();
  return {
    get(settings) {
      const reach = settings.reach ?? 'operator';
      // The reach is part of the key: the same issuer entered by a family
      // must not ride on a document fetched with an operator's reach.
      const key = JSON.stringify([
        reach,
        settings.issuer,
        settings.clientId,
        settings.clientSecret,
      ]);
      let entry = entries.get(key);
      if (entry === undefined) {
        entry = discovery(
          new URL(settings.issuer),
          settings.clientId,
          // A string here is the client secret (client_secret_post).
          settings.clientSecret,
          undefined,
          { [client.customFetch]: deps.fetchFor(reach), timeout: 10 },
        );
        entries.set(key, entry);
        entry.catch(() => {
          if (entries.get(key) === entry) entries.delete(key);
        });
      }
      return entry;
    },
    invalidate() {
      entries.clear();
    },
  };
}

/** The way to the provider and the state to keep for the way back. */
export async function beginSignIn(
  configuration: client.Configuration,
  config: OidcConfigName,
  redirectUri: string,
  carry: Pick<FlowState, 'family' | 'invitation' | 'terms'> = {},
): Promise<{ url: URL; flow: FlowState }> {
  const flow: FlowState = {
    ...carry,
    config,
    state: client.randomState(),
    nonce: client.randomNonce(),
    verifier: client.randomPKCECodeVerifier(),
  };
  const url = client.buildAuthorizationUrl(configuration, {
    redirect_uri: redirectUri,
    scope: OIDC_SCOPES,
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: await client.calculatePKCECodeChallenge(flow.verifier),
    code_challenge_method: 'S256',
  });
  return { url, flow };
}

/** What the way back yields: who the provider says signed in. */
export interface SignedInIdentity {
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
}

/**
 * Exchanges the code and reads the ID token. `currentUrl` must be built from
 * PUBLIC_URL with the request's query (blueprint, finding 3): openid-client
 * derives the token request's `redirect_uri` from it, and a host from the
 * request would be refused as soon as the app is reachable under a second
 * name. Throws when the provider refuses or the token does not check out.
 */
export async function finishSignIn(
  configuration: client.Configuration,
  currentUrl: URL,
  flow: FlowState,
  grant: OidcLibrary['authorizationCodeGrant'] = client.authorizationCodeGrant,
): Promise<SignedInIdentity> {
  const tokens = await grant(configuration, currentUrl, {
    pkceCodeVerifier: flow.verifier,
    expectedState: flow.state,
    expectedNonce: flow.nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (claims === undefined) throw new Error('The provider sent no ID token');
  const email = typeof claims.email === 'string' && claims.email !== '' ? claims.email : null;
  return {
    issuer: configuration.serverMetadata().issuer,
    subject: claims.sub,
    email,
    emailVerified: claims.email_verified === true,
  };
}
