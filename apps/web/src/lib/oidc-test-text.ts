import { OIDC_TEST_FAILURES, type OidcTestFailure } from '@sevenbowls/shared';

/**
 * The sentence key for each cause of a failed connection test (Slices 23,
 * 27), under the text group of the page that shows it: the admin settings
 * (`admin.settings.oidc.failure`) or a family's own provider
 * (`familyOidc.failure`), whose sentences speak to a family admin. A value
 * the page does not know (an older or newer server) gets the general
 * sentence, `<group>.unknown`; a test holds both groups to every code.
 */
export function oidcFailureKey(group: string, failure: OidcTestFailure | null): string {
  return failure !== null && (OIDC_TEST_FAILURES as readonly string[]).includes(failure)
    ? `${group}.${failure}`
    : `${group}.unknown`;
}
