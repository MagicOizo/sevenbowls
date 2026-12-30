import type { useI18n } from 'vue-i18n';

import { PasskeyError } from './passkeys';
import { ApiError } from './session';

type Translate = ReturnType<typeof useI18n>['t'];

/** The API codes the family app has a sentence for (`errors.*`). */
const KNOWN = [
  'passkey_failed',
  'passkey_last',
  'login_code_invalid',
  'invitation_invalid',
  'registration_unavailable',
  'registration_throttled',
  'registration_closed',
  'registration_code_invalid',
  'family_slug_taken',
  'invitation_not_pending',
  'email_taken',
  'member_self',
  'member_state',
  'ingredient_name_taken',
  'category_name_taken',
  'category_protected',
  'category_order_mismatch',
  'meal_slot_name_taken',
  'meal_slot_protected',
  'meal_slot_order_mismatch',
  'meal_slot_last',
  'dish_name_taken',
  'dish_deleted',
  'ingredient_deleted',
  'ingredient_in_use',
  'file_too_large',
  'file_type_unsupported',
  'import_unreachable',
  'import_not_a_page',
  'import_no_recipe',
  'oidc_provider_in_use',
  'oidc_not_tested',
  'local_sign_in_closed',
  'local_sign_in_not_closable',
  'retention_above_server_max',
  'terms_pending',
  'oidc_config_incomplete',
  'forbidden',
  'not_found',
  'unauthenticated',
  'rate_limited',
  'maintenance',
] as const;

type Known = (typeof KNOWN)[number];

function isKnown(code: string): code is Known {
  return (KNOWN as readonly string[]).includes(code);
}

/**
 * The sentence for a failed step: what the browser's passkey dialog said, the
 * API's own codes, and the general one — translated from the code, never the
 * API's English message (§2.2).
 */
export function errorText(t: Translate, error: unknown): string {
  if (error instanceof PasskeyError) return t(`errors.passkey.${error.problem}`);
  if (error instanceof ApiError && isKnown(error.code)) return t(`errors.${error.code}`);
  return t('errors.other');
}

/** The sentence for an API code kept from an earlier answer. */
export function codeText(t: Translate, code: string): string {
  return isKnown(code) ? t(`errors.${code}`) : t('errors.other');
}

/** Whether the person closed the browser's passkey dialog: a choice, said quietly. */
export function isCancelled(error: unknown): boolean {
  return error instanceof PasskeyError && error.problem === 'cancelled';
}
