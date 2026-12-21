/**
 * Sign-in through an OpenID Connect provider (Notes/sevenbowls-plan.md,
 * package OIDC, Slices 23 ff.; after eunomia's oidc-blueprint.md). The API
 * owns the flow; the names, codes and the one source of the redirect URI live
 * here because the settings pages show them.
 */

/**
 * The configurations there are. `admin`: the server admins' own provider,
 * apart from the families' (§2.5.1). The central one for families follows in
 * Slice 25, a family's own in Slice 27.
 */
export const OIDC_CONFIGS = ['admin'] as const;

export type OidcConfigName = (typeof OIDC_CONFIGS)[number];

/**
 * Where the provider sends the browser back. The route and the line the
 * settings page offers to copy are built from these, so what is entered at
 * the provider and what answers cannot drift apart.
 */
export const ADMIN_OIDC_CALLBACK_PATH = '/admin/api/v1/auth/oidc/callback';
export const FAMILY_OIDC_CALLBACK_PATH = '/api/v1/auth/oidc/callback';

/**
 * The redirect URI to register at the provider: from PUBLIC_URL, never from a
 * request — the provider compares it character by character, and a value from
 * the request could be steered from outside.
 */
export function oidcRedirectUri(publicUrl: string, path: string): string {
  return `${publicUrl.replace(/\/+$/, '')}${path}`;
}

/** The longest button label; empty means the default ("Sign in with …"). */
export const OIDC_BUTTON_LABEL_MAX_LENGTH = 50;

/**
 * An issuer as it is entered: an https URL, without query or fragment, and not
 * the discovery document itself — the path to it is added during discovery,
 * which then checks that the document names the same issuer. Entering the
 * `.well-known` URL would switch exactly that check off.
 */
export function isOidcIssuer(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    !url.pathname.includes('/.well-known/')
  );
}

/**
 * Why a connection test failed. A code the page turns into a sentence; the
 * technical detail ("ENOTFOUND", "HTTP 404") travels beside it.
 *  - `address_blocked`: the address may not be opened from here (loopback,
 *    link-local, …);
 *  - `discovery_failed`: no valid discovery document for this issuer;
 *  - `no_asymmetric_alg`: the provider signs only with a shared secret (or
 *    names no algorithm), which cannot be verified — the most common snag;
 *  - `no_jwks_uri`, `jwks_unreachable`, `jwks_no_keys`: no published signing key.
 */
export const OIDC_TEST_FAILURES = [
  'address_blocked',
  'discovery_failed',
  'no_asymmetric_alg',
  'no_jwks_uri',
  'jwks_unreachable',
  'jwks_no_keys',
] as const;

export type OidcTestFailure = (typeof OIDC_TEST_FAILURES)[number];

export function isOidcTestFailure(value: unknown): value is OidcTestFailure {
  return typeof value === 'string' && (OIDC_TEST_FAILURES as readonly string[]).includes(value);
}

/** The outcome of the last connection test, as stored. */
export interface OidcTestStatus {
  /** ISO timestamp. */
  at: string;
  result: 'ok' | 'error';
  /** Set when `result` is `error`. */
  error: OidcTestFailure | null;
  /** The technical words of the failure, untranslated. */
  detail: string | null;
}

/** What a configuration needs before it can be switched on or tested. */
export const OIDC_REQUIRED_FIELDS = ['issuer', 'clientId', 'clientSecret'] as const;

export type OidcRequiredField = (typeof OIDC_REQUIRED_FIELDS)[number];

/** The settings page's view of one configuration (besides its values). */
export interface OidcConfigView {
  /** The line to enter at the provider. */
  redirectUri: string;
  /** What is still missing to switch it on or test it; empty when complete. */
  missing: OidcRequiredField[];
  /** Null until a test has run for the current provider. */
  lastTest: OidcTestStatus | null;
}

/** The answer of `POST /admin/api/v1/settings/oidc/<config>/test`. */
export interface OidcTestAnswer {
  status: OidcTestStatus;
}
