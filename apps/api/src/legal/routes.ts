import {
  LEGAL_PAGES,
  LOCALES,
  type LegalAnswer,
  type LegalContent,
  type LegalPage,
  type Locale,
  legalSettingKey,
} from '@sevenbowls/shared';
import type { Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import type { Queryable } from '../db/pool.js';

/**
 * Imprint and privacy policy (Notes/sevenbowls-plan.md §2.5.2) — the one
 * thing anyone may read without signing in: they must be reachable
 * "unmittelbar", also from the sign-in and invitation pages.
 *
 * Reads only the eight legal rows, never the rest of the settings: a public
 * route that loaded everything would be one mistake away from handing out
 * the mail configuration.
 */
export async function readLegal(db: Queryable): Promise<LegalAnswer> {
  const result = await db.query<{ key: string; value: string; updated_at: Date }>(
    `SELECT key, value, updated_at FROM system_settings WHERE key LIKE 'legal.%'`,
  );
  const stored = new Map(result.rows.map((row) => [row.key, row]));
  const answer: LegalAnswer = { imprint: {}, privacy: {} };
  for (const page of LEGAL_PAGES) {
    for (const locale of LOCALES) {
      const content = contentOf(stored, page, locale);
      if (content) answer[page][locale] = content;
    }
  }
  return answer;
}

/**
 * A link wins over a text (registry.ts): the admin chose to point elsewhere.
 * A text says when it was last saved, from the row and not from the text.
 */
function contentOf(
  stored: Map<string, { value: string; updated_at: Date }>,
  page: LegalPage,
  locale: Locale,
): LegalContent | null {
  const url = stored.get(legalSettingKey(page, locale, 'Url'))?.value;
  if (url) return { kind: 'url', url };
  const text = stored.get(legalSettingKey(page, locale, 'Text'));
  if (text?.value) {
    return { kind: 'text', text: text.value, updatedAt: text.updated_at.toISOString() };
  }
  return null;
}

/** The pages with no content in any language; the admin area points them out. */
export function missingLegalPages(answer: LegalAnswer): LegalPage[] {
  return LEGAL_PAGES.filter((page) => Object.keys(answer[page]).length === 0);
}

/** `GET /api/v1/legal`, on the family router, without sign-in. */
export function addLegalRoutes(router: Router, deps: ApiDeps): void {
  router.get('/legal', async (_req, res) => {
    // Always asked again, so a corrected imprint shows at once.
    res.set('Cache-Control', 'no-cache');
    res.json(await readLegal(deps.pool));
  });
}
