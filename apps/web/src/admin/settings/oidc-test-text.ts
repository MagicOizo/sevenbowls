import type { OidcTestFailure } from '@sevenbowls/shared';

/**
 * The sentence key for each cause of a failed connection test (Slice 23). A
 * table over the type: a new code without a sentence does not compile. A
 * value the page does not know (an older or newer server) gets the general
 * sentence.
 */
const FAILURE_KEYS: Readonly<Record<OidcTestFailure, string>> = {
  address_blocked: 'admin.settings.oidc.failure.address_blocked',
  discovery_failed: 'admin.settings.oidc.failure.discovery_failed',
  no_asymmetric_alg: 'admin.settings.oidc.failure.no_asymmetric_alg',
  no_jwks_uri: 'admin.settings.oidc.failure.no_jwks_uri',
  jwks_unreachable: 'admin.settings.oidc.failure.jwks_unreachable',
  jwks_no_keys: 'admin.settings.oidc.failure.jwks_no_keys',
};

export function oidcFailureKey(failure: OidcTestFailure | null): string {
  return (failure && FAILURE_KEYS[failure]) ?? 'admin.settings.oidc.failure.unknown';
}
