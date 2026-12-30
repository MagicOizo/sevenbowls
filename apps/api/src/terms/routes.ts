import { isLocale, type Locale, LOCALES } from '@sevenbowls/shared';
import type { Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import { PDF_CSP } from '../files/routes.js';
import { notFound } from '../lib/api-error.js';
import { findPublishedTerms, readTerms, readTermsPdf } from './repository.js';

/**
 * The terms of use, read without signing in (Slice 38): the registration and
 * the invitation pages show them before anyone has an account.
 *
 *  - `GET /api/v1/terms` → the version in force, the one announced, the list;
 *  - `GET /api/v1/terms/:version` → one published version;
 *  - `GET /api/v1/terms/:version/pdf?lang=` → its PDF, made when it was
 *    published and never again: cached for good.
 */

/** A version number in a path: a positive integer, nothing else. */
export function versionParam(value: string | undefined): number | null {
  return value !== undefined && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : null;
}

export function addTermsRoutes(router: Router, deps: ApiDeps): void {
  router.get('/terms', async (_req, res) => {
    // Asked again each time: an announced version can take effect any minute.
    res.set('Cache-Control', 'no-cache');
    res.json(await readTerms(deps.pool));
  });

  router.get('/terms/:version', async (req, res) => {
    const version = versionParam(req.params.version);
    const found = version === null ? null : await findPublishedTerms(deps.pool, version);
    if (found === null) throw notFound();
    res.set('Cache-Control', 'public, max-age=86400, immutable');
    res.json(found);
  });

  router.get('/terms/:version/pdf', async (req, res) => {
    const version = versionParam(req.params.version);
    if (version === null) throw notFound();
    const asked =
      typeof req.query.lang === 'string' && isLocale(req.query.lang) ? req.query.lang : 'de';
    // The language asked for, else the one the version has.
    let pdf: Buffer | null = null;
    let locale: Locale = asked;
    for (const candidate of [asked, ...LOCALES.filter((other) => other !== asked)]) {
      pdf = await readTermsPdf(deps.pool, version, candidate);
      if (pdf !== null) {
        locale = candidate;
        break;
      }
    }
    if (pdf === null) throw notFound();
    const name = `${locale === 'de' ? 'nutzungsbedingungen' : 'terms-of-use'}-${String(version)}.pdf`;
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': `inline; filename="${name}"`,
      'Content-Security-Policy': PDF_CSP,
      'Content-Language': locale,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(pdf);
  });
}
