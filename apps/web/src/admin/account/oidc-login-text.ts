import { type OidcLoginFailure, isOidcLoginFailure } from '@sevenbowls/shared';

/**
 * The sentence key for each reason a sign-in through the provider came back
 * without a session (Slice 24). A table over the type: a new code without a
 * sentence does not compile. A value the page does not know (an older or
 * newer server, a hand-made URL) gets the general sentence.
 */
const FAILURE_KEYS: Readonly<Record<OidcLoginFailure, string>> = {
  disabled: 'admin.session.oidcFailure.disabled',
  flow_invalid: 'admin.session.oidcFailure.flow_invalid',
  provider_refused: 'admin.session.oidcFailure.provider_refused',
  provider_unreachable: 'admin.session.oidcFailure.provider_unreachable',
  exchange_failed: 'admin.session.oidcFailure.exchange_failed',
  email_missing: 'admin.session.oidcFailure.email_missing',
  email_unverified: 'admin.session.oidcFailure.email_unverified',
  no_account: 'admin.session.oidcFailure.no_account',
  identity_conflict: 'admin.session.oidcFailure.identity_conflict',
  account_inactive: 'admin.session.oidcFailure.account_inactive',
  // Only a family's way back takes an invitation along (Slice 26).
  invitation_invalid: 'admin.session.oidcFailure.invitation_invalid',
  terms_changed: 'admin.session.oidcFailure.terms_changed',
  rate_limited: 'admin.session.oidcFailure.rate_limited',
  failed: 'admin.session.oidcFailure.failed',
};

export function oidcLoginFailureKey(code: string): string {
  return isOidcLoginFailure(code) ? FAILURE_KEYS[code] : FAILURE_KEYS.failed;
}
