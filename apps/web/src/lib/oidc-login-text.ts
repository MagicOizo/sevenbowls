import { type OidcLoginFailure, isOidcLoginFailure } from '@sevenbowls/shared';

/**
 * The sentence key for each reason a family's sign-in through its provider
 * ended without a session (Slice 26), on the way back (`?oidc_error=`) or
 * at the start (`oidc_sign_in_failed` with `details.reason`). A table over
 * the type: a new code without a sentence does not compile. A value the page
 * does not know (an older or newer server, a hand-made URL) gets the general
 * sentence.
 */
const FAILURE_KEYS: Readonly<Record<OidcLoginFailure, string>> = {
  disabled: 'login.oidcFailure.disabled',
  flow_invalid: 'login.oidcFailure.flow_invalid',
  provider_refused: 'login.oidcFailure.provider_refused',
  provider_unreachable: 'login.oidcFailure.provider_unreachable',
  exchange_failed: 'login.oidcFailure.exchange_failed',
  email_missing: 'login.oidcFailure.email_missing',
  email_unverified: 'login.oidcFailure.email_unverified',
  no_account: 'login.oidcFailure.no_account',
  identity_conflict: 'login.oidcFailure.identity_conflict',
  account_inactive: 'login.oidcFailure.account_inactive',
  invitation_invalid: 'login.oidcFailure.invitation_invalid',
  terms_changed: 'login.oidcFailure.terms_changed',
  rate_limited: 'login.oidcFailure.rate_limited',
  failed: 'login.oidcFailure.failed',
};

export function oidcLoginFailureKey(code: unknown): string {
  return isOidcLoginFailure(code) ? FAILURE_KEYS[code] : FAILURE_KEYS.failed;
}
