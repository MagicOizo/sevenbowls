import { OIDC_TEST_FAILURES } from '@sevenbowls/shared';
import { beforeAll, describe, expect, test } from 'vitest';

import { installAdminMessages } from '../admin/locale-messages';
import { i18n } from './i18n';
import { oidcFailureKey } from './oidc-test-text';

describe('the sentences of a failed connection test (Slices 23, 27)', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('every cause has a sentence in both languages, for both pages', () => {
    for (const group of ['admin.settings.oidc.failure', 'familyOidc.failure']) {
      for (const failure of [...OIDC_TEST_FAILURES, null]) {
        const key = oidcFailureKey(group, failure);
        for (const locale of ['de', 'en'] as const) {
          expect(i18n.global.te(key, locale), `${locale}: ${key}`).toBe(true);
        }
      }
    }
  });

  test('a cause the page does not know gets the general sentence', () => {
    expect(oidcFailureKey('familyOidc.failure', 'brand_new' as never)).toBe(
      'familyOidc.failure.unknown',
    );
    expect(oidcFailureKey('familyOidc.failure', 'jwks_no_keys')).toBe(
      'familyOidc.failure.jwks_no_keys',
    );
  });
});
