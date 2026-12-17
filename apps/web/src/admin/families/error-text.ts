import type { useI18n } from 'vue-i18n';

import { AdminApiError } from '../api';
import { errorText } from '../settings/error-text';

type Translate = ReturnType<typeof useI18n>['t'];

/** The error codes the families pages have a sentence for (admin.families.errors). */
const KNOWN = [
  'family_slug_taken',
  'family_state',
  'family_confirmation',
  'family_has_admin',
  'email_taken',
  'invitation_not_pending',
  'not_found',
  'bad_request',
] as const;

type Known = (typeof KNOWN)[number];

function isKnown(code: string): code is Known {
  return (KNOWN as readonly string[]).includes(code);
}

/**
 * The sentence for a failed call on the families pages: their own codes
 * first, the slug's reason spelled out, everything else as on the settings
 * page (session, rate limit, the general one).
 */
export function familyErrorText(t: Translate, error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.code === 'family_slug_invalid') {
      return error.details.problem === 'reserved'
        ? t('admin.families.errors.slugReserved')
        : t('admin.families.errors.slugFormat');
    }
    if (error.code === 'family_state' && typeof error.details.status === 'string') {
      return t('admin.families.errors.family_state', {
        status: t(`admin.families.status.${error.details.status}`),
      });
    }
    if (isKnown(error.code)) return t(`admin.families.errors.${error.code}`);
  }
  return errorText(t, error);
}
