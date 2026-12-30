import {
  type AdminTermsAnswer,
  earliestTermsDay,
  ERROR_CODES,
  isLocale,
  isTermsDay,
  type Locale,
  PERMISSIONS,
  TERMS_SUMMARY_MAX_LENGTH,
  TERMS_TEXT_MAX_LENGTH,
  termsEffectiveAt,
  TERMS_PATH,
} from '@sevenbowls/shared';
import type { Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import type { Queryable } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { PDF_CSP } from '../files/routes.js';
import { ApiError, badRequest } from '../lib/api-error.js';
import { auditTermsPublished } from '../lib/audit.js';
import { broadcast, listFamilyAdmins } from '../mail/broadcast.js';
import { createMailer, type MailAttachment } from '../mail/mailer.js';
import { mailLink, termsNoticeMail } from '../mail/templates.js';
import { parseBody } from '../passkeys/shared.js';
import { renderTermsPdf } from './pdf.js';
import {
  deleteTermsDraft,
  findPublishedTerms,
  listPublishedTerms,
  lockTermsDraft,
  nextTermsVersion,
  publishTermsDraft,
  readTermsDraft,
  readTermsPdf,
  readTermsRefs,
  saveTermsDraft,
} from './repository.js';

/**
 * The terms of use in the admin area (Slice 38), under `admin.settings`:
 *
 *  - `GET  /terms` → the draft, the published versions, the next number and
 *    the earliest day it may take effect;
 *  - `PUT  /terms/draft` → saves the draft (made with the next number);
 *  - `DELETE /terms/draft` → throws it away;
 *  - `POST /terms/draft/pdf` → the PDF of a text as it stands in the form,
 *    marked as a draft, before anything is published;
 *  - `POST /terms/publish` → publishes the saved draft for a day: from then
 *    on nothing in it changes (migration 025 holds that), and its PDFs are
 *    made once and kept.
 *
 * The rule for that day: six full weeks of notice from the second version
 * on (TERMS_NOTICE_DAYS), the first may take effect at once. While a version
 * is announced and not yet in force, no other is published (Slice 39): each
 * family answers one change at a time.
 *
 * Once published, every family admin of an active family hears by mail in
 * their language, with the version as PDF (Slice 39).
 */

const draftSchema = z.object({
  textDe: z.string().max(TERMS_TEXT_MAX_LENGTH),
  textEn: z.string().max(TERMS_TEXT_MAX_LENGTH),
  summaryDe: z.string().max(TERMS_SUMMARY_MAX_LENGTH),
  summaryEn: z.string().max(TERMS_SUMMARY_MAX_LENGTH),
});

const previewSchema = z.object({
  text: z.string().max(TERMS_TEXT_MAX_LENGTH),
  locale: z.string().refine(isLocale),
  effectiveOn: z.string().refine(isTermsDay).optional(),
});

const publishSchema = z.object({ effectiveOn: z.string().refine(isTermsDay) });

/** Where a family admin answers: the family page's card, or the gate in front of it (web). */
const FAMILY_TERMS_PAGE = '/family/terms';

/** The paths that take a larger body than the rest (app.ts): two texts of 60 000 characters. */
export const TERMS_ADMIN_PATH = '/admin/api/v1/terms';

function pdfHeaders(name: string, size: number) {
  return {
    'Content-Type': 'application/pdf',
    'Content-Length': String(size),
    'Content-Disposition': `inline; filename="${name}"`,
    'Content-Security-Policy': PDF_CSP,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

export async function adminTermsAnswer(
  db: Queryable,
  now: Date = new Date(),
): Promise<AdminTermsAnswer> {
  const versions = await listPublishedTerms(db);
  return {
    draft: await readTermsDraft(db),
    versions,
    upcoming: (await readTermsRefs(db, now)).upcoming?.version ?? null,
    nextVersion: await nextTermsVersion(db),
    earliestDay: earliestTermsDay(versions.length === 0, now),
  };
}

export function addTermsAdminRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config } = deps;
  const guards = [
    createRequireAuth(pool, deps.keys, 'admin'),
    createRequirePermission(pool, PERMISSIONS.ADMIN_SETTINGS),
  ];
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  /**
   * The announcement of a published version to every family admin of an
   * active family, one after the other in the background (mail/broadcast.ts):
   * in their language, with the PDF in it, else in the other one.
   */
  function announce(version: number, publishedAt: Date): void {
    void (async () => {
      const published = await findPublishedTerms(pool, version);
      if (published === null) return;
      const pdfs: Record<Locale, Buffer | null> = {
        de: await readTermsPdf(pool, version, 'de'),
        en: await readTermsPdf(pool, version, 'en'),
      };
      const effectiveAt = new Date(published.effectiveAt);
      const pdfFor = (locale: Locale): { locale: Locale; pdf: Buffer } | null => {
        const other: Locale = locale === 'de' ? 'en' : 'de';
        const pdf = pdfs[locale] ?? pdfs[other];
        return pdf ? { locale: pdfs[locale] ? locale : other, pdf } : null;
      };
      const recipients = await listFamilyAdmins(pool);
      await broadcast(
        mailer,
        recipients,
        'terms_notice',
        (recipient) =>
          termsNoticeMail(recipient.locale, {
            name: recipient.displayName,
            familyName: recipient.familyName,
            version,
            effectiveAt,
            immediate: effectiveAt.getTime() <= publishedAt.getTime(),
            summary:
              published.summaries[recipient.locale] ??
              published.summaries[recipient.locale === 'de' ? 'en' : 'de'] ??
              '',
            attached: pdfFor(recipient.locale) !== null,
            termsLink: mailLink(config.publicUrl, TERMS_PATH),
            decideLink: mailLink(config.publicUrl, FAMILY_TERMS_PAGE),
          }),
        (recipient): MailAttachment[] => {
          const found = pdfFor(recipient.locale);
          if (found === null) return [];
          const name = found.locale === 'de' ? 'nutzungsbedingungen' : 'terms-of-use';
          return [
            {
              filename: `${name}-${String(version)}.pdf`,
              content: found.pdf,
              contentType: 'application/pdf',
            },
          ];
        },
      );
    })().catch((error: unknown) => {
      console.error('The announcement of the terms failed:', error);
    });
  }

  router.get('/terms', ...guards, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await adminTermsAnswer(pool));
  });

  router.put('/terms/draft', ...guards, async (req, res) => {
    const draft = parseBody(draftSchema, req.body);
    await withTransaction(pool, (client) => saveTermsDraft(client, draft));
    res.set('Cache-Control', 'no-store');
    res.json(await adminTermsAnswer(pool));
  });

  router.delete('/terms/draft', ...guards, async (_req, res) => {
    await deleteTermsDraft(pool);
    res.set('Cache-Control', 'no-store');
    res.json(await adminTermsAnswer(pool));
  });

  router.post('/terms/draft/pdf', ...guards, async (req, res) => {
    const input = parseBody(previewSchema, req.body);
    const locale = input.locale as Locale;
    const pdf = await renderTermsPdf({
      text: input.text,
      version: await nextTermsVersion(pool),
      effectiveAt: termsEffectiveAt(input.effectiveOn ?? earliestTermsDay(false)),
      locale,
      instance: config.publicUrl,
      draft: true,
    });
    res.set(pdfHeaders(locale === 'de' ? 'entwurf.pdf' : 'draft.pdf', pdf.length));
    res.end(pdf);
  });

  router.post('/terms/publish', ...guards, async (req, res) => {
    const { effectiveOn } = parseBody(publishSchema, req.body);
    const user = getAuthUser(res);
    const now = new Date();
    const published = await withTransaction(pool, async (client) => {
      const version = await lockTermsDraft(client);
      const draft = version === null ? null : await readTermsDraft(client);
      if (version === null || draft === null) {
        throw new ApiError(409, ERROR_CODES.TERMS_NO_DRAFT, 'There is no draft to publish');
      }
      const announced = (await readTermsRefs(client, now)).upcoming;
      if (announced !== null) {
        throw new ApiError(
          409,
          ERROR_CODES.TERMS_ALREADY_ANNOUNCED,
          'A version is announced and not in force yet',
          { version: announced.version },
        );
      }
      if (!draft.textDe.trim() && !draft.textEn.trim()) {
        throw badRequest('The draft has no text');
      }
      const isFirst = version === 1;
      if (!isFirst && !draft.summaryDe.trim() && !draft.summaryEn.trim()) {
        throw badRequest('A new version needs a summary of its changes');
      }
      const earliest = earliestTermsDay(isFirst, now);
      if (effectiveOn < earliest) {
        throw new ApiError(
          400,
          ERROR_CODES.TERMS_NOTICE_TOO_SHORT,
          'The version must be announced six weeks before it takes effect',
          { earliest },
        );
      }
      const effectiveAt = termsEffectiveAt(effectiveOn, now);
      const pdfOf = async (text: string, locale: Locale) =>
        text.trim()
          ? renderTermsPdf({ text, version, effectiveAt, locale, instance: config.publicUrl })
          : null;
      await publishTermsDraft(client, {
        version,
        effectiveAt,
        publishedBy: user.id,
        pdfDe: await pdfOf(draft.textDe, 'de'),
        pdfEn: await pdfOf(draft.textEn, 'en'),
      });
      return { version, effectiveAt };
    });
    auditTermsPublished({
      user: user.id,
      version: published.version,
      effectiveAt: published.effectiveAt.toISOString(),
      ip: req.ip,
    });
    announce(published.version, now);
    res.set('Cache-Control', 'no-store');
    res.json(await adminTermsAnswer(pool));
  });
}
