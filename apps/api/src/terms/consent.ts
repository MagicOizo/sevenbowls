import { ERROR_CODES, LOCALES, type TermsConsent } from '@sevenbowls/shared';
import { z } from 'zod';

import type { Queryable } from '../db/pool.js';
import { ApiError } from '../lib/api-error.js';
import { coveredVersions, readTerms } from './repository.js';

/** The agreement in a request body: `{ version, locale }`. */
export const termsConsentSchema = z.object({
  version: z.number().int().positive().max(999_999),
  locale: z.enum(LOCALES),
});

/**
 * What registering or accepting an invitation needs from the terms of use
 * (Slice 38): nothing while none are in force (a home lab), else the consent
 * to the latest published version. Answers with the versions to record, or
 * throws `409 terms_changed` — the page showed an older version, or none —
 * with the latest version, so the page can show it and ask again.
 */
export async function requireTermsConsent(
  db: Queryable,
  consent: TermsConsent | undefined,
): Promise<{ versions: number[]; consent: TermsConsent } | null> {
  const terms = await readTerms(db);
  if (terms.current === null) return null;
  const versions = consent === undefined ? null : coveredVersions(terms, consent);
  if (versions === null || consent === undefined) {
    const latest = terms.upcoming ?? terms.current;
    throw new ApiError(
      409,
      ERROR_CODES.TERMS_CHANGED,
      'Agree to the latest version of the terms of use',
      { version: latest.version },
    );
  }
  return { versions, consent };
}
