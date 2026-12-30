/**
 * Sign-in through an OpenID Connect provider (Notes/sevenbowls-plan.md,
 * package OIDC, Slices 23 ff.; after eunomia's oidc-blueprint.md). The API
 * owns the flow; the names, codes and the one source of the redirect URI live
 * here because the settings pages show them.
 */

/**
 * The configurations in the system settings. `admin`: the server admins' own
 * provider, apart from the families' (§2.5.1); `family`: the central provider
 * for every family on the sign-in method `central` (Slice 25). A family's own
 * provider (Slice 27) lives with the family (`family_oidc_providers`), not here.
 */
export const OIDC_CONFIGS = ['admin', 'family'] as const;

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

/** The answer of `POST /admin/api/v1/settings/oidc/<config>/test` and `POST /api/v1/family/oidc/test`. */
export interface OidcTestAnswer {
  status: OidcTestStatus;
}

/**
 * A family's own provider as its family admins see it (Slice 27), from
 * `GET`/`PUT /api/v1/family/oidc`. The secret never leaves the server: only
 * whether one is stored.
 */
export interface FamilyOidcView extends OidcConfigView {
  issuer: string | null;
  clientId: string | null;
  secretSet: boolean;
  buttonLabel: string | null;
  /** The family signs in with it now: issuer, client ID and secret are fixed until it chooses another method. */
  inUse: boolean;
}

/**
 * What `PUT /api/v1/family/oidc` takes. The secret: left out keeps the stored
 * one, a string replaces it. Empty issuer, client ID or label clear them.
 */
export interface FamilyOidcInput {
  issuer: string;
  clientId: string;
  clientSecret?: string;
  buttonLabel: string;
}

/**
 * Why a sign-in through a provider did not end in a session (Slice 24). The
 * callback is a navigation, not a fetch, so it answers with a redirect to the
 * sign-in page carrying one of these as `?oidc_error=`; the page turns it
 * into a sentence. Everything outside this list becomes `failed`, its detail
 * stays in the log.
 *  - `disabled`: the provider is switched off or incomplete;
 *  - `flow_invalid`: the flow cookie is missing, expired or does not match;
 *  - `provider_refused`: the provider answered with an error (e.g. access denied);
 *  - `provider_unreachable`: discovery failed;
 *  - `exchange_failed`: the code could not be exchanged or the ID token was invalid;
 *  - `email_missing`: no address in the ID token, so a first link is impossible;
 *  - `email_unverified`: the provider does not vouch for the address;
 *  - `no_account`: nobody here has that address (no account is ever created);
 *  - `identity_conflict`: the account found is linked to another identity;
 *  - `account_inactive`: the account is disabled or not yet set up;
 *  - `invitation_invalid`: the invitation taken to the provider was accepted,
 *    withdrawn or ran out meanwhile (families only, Slice 26);
 *  - `terms_changed`: terms of use took effect while the invitation was at
 *    the provider; the page asks for the agreement again (Slice 38);
 *  - `rate_limited`: too many sign-ins from this address for now.
 */
export const OIDC_LOGIN_FAILURES = [
  'disabled',
  'flow_invalid',
  'provider_refused',
  'provider_unreachable',
  'exchange_failed',
  'email_missing',
  'email_unverified',
  'no_account',
  'identity_conflict',
  'account_inactive',
  'invitation_invalid',
  'terms_changed',
  'rate_limited',
  'failed',
] as const;

export type OidcLoginFailure = (typeof OIDC_LOGIN_FAILURES)[number];

export function isOidcLoginFailure(value: unknown): value is OidcLoginFailure {
  return typeof value === 'string' && (OIDC_LOGIN_FAILURES as readonly string[]).includes(value);
}

/** The query parameter that carries an {@link OidcLoginFailure} back to the sign-in page. */
export const OIDC_ERROR_PARAM = 'oidc_error';

/**
 * What a sign-in page may know before anyone signs in: whether there is a
 * provider button, and its label (null: the default wording). Nothing about
 * the provider itself.
 */
export interface SignInOptions {
  oidc: { label: string | null } | null;
}

/**
 * Where a family's sign-in through a provider starts (Slice 26): a POST with
 * `{ slug }` or `{ invitation }` — a fetch, not a link, so an invitation's
 * token never stands in a URL — answering with the provider's address.
 */
export const FAMILY_OIDC_START_PATH = '/api/v1/auth/oidc/start';

/** What `POST /api/v1/auth/oidc/start` answers: where the page sends the browser. */
export interface OidcStartAnswer {
  url: string;
}
