import type { useI18n } from 'vue-i18n';

import { AdminApiError } from '../api';

type Translate = ReturnType<typeof useI18n>['t'];

/** The error codes the settings page has a sentence for (admin.settings.errors). */
const KNOWN = [
  'setting_invalid',
  'setting_unknown',
  'setting_readonly',
  'mail_not_configured',
  'mail_send_failed',
  'oidc_config_incomplete',
  'unauthenticated',
  'rate_limited',
] as const;

type Known = (typeof KNOWN)[number];

function isKnown(code: string): code is Known {
  return (KNOWN as readonly string[]).includes(code);
}

/**
 * The sentence for a failed call: translated from the error code, never the
 * API's English message (§2.2). An unknown failure gets the general one.
 */
export function errorText(t: Translate, error: unknown): string {
  if (!(error instanceof AdminApiError) || !isKnown(error.code)) {
    return t('admin.settings.errors.other');
  }
  if (error.code === 'setting_invalid') {
    const expected = typeof error.details.expected === 'string' ? error.details.expected : '';
    return t('admin.settings.errors.setting_invalid', { expected });
  }
  if (error.code === 'oidc_config_incomplete') {
    const missing = typeof error.details.missing === 'string' ? error.details.missing : '';
    const fields = missing
      .split(',')
      .filter((field) => ['issuer', 'clientId', 'clientSecret'].includes(field))
      .map((field) => t(`admin.settings.oidc.fields.${field}`))
      .join(', ');
    return t('admin.settings.errors.oidc_config_incomplete', { fields });
  }
  return t(`admin.settings.errors.${error.code}`);
}
