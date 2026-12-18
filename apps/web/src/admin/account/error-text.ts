import type { useI18n } from 'vue-i18n';

import { PasskeyError } from '../../lib/passkeys';
import { AdminApiError } from '../api';
import { errorText } from '../settings/error-text';

type Translate = ReturnType<typeof useI18n>['t'];

/** The API codes the passkey and admin pages have a sentence for (admin.accountErrors). */
const KNOWN = [
  'passkey_failed',
  'setup_link_invalid',
  'passkey_last',
  'admin_self',
  'admin_email_taken',
  'admin_state',
  'not_found',
] as const;

type Known = (typeof KNOWN)[number];

function isKnown(code: string): code is Known {
  return (KNOWN as readonly string[]).includes(code);
}

/**
 * The sentence for a failed step on the sign-in, setup, account and admins
 * pages: what the browser's passkey dialog said, the API's own codes, and
 * everything else as on the settings page (session, rate limit, the general one).
 */
export function accountErrorText(t: Translate, error: unknown): string {
  if (error instanceof PasskeyError) return t(`admin.accountErrors.${error.problem}`);
  if (error instanceof AdminApiError && isKnown(error.code)) {
    return t(`admin.accountErrors.${error.code}`);
  }
  return errorText(t, error);
}
