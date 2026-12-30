import {
  LEGAL_PAGES,
  LEGAL_PATHS,
  type LegalAnswer,
  type Locale,
  LOCALES,
  pickLegal,
  pickTermsText,
  shownTermsVersion,
  TERMS_DATA_ID,
  TERMS_PATH,
  TERMS_VERSION_PARAM,
  type TermsAnswer,
  type TermsPageData,
  termsPdfPath,
  type TermsVersion,
} from '@sevenbowls/shared';
import { renderMarkdown } from '@sevenbowls/shared/markdown';
import type { Request, Response } from 'express';

import type { Queryable } from '../db/pool.js';
import { escapeHtml, fillShell, formatDate, legalLocaleOf } from '../legal/page.js';
import { readLegal } from '../legal/routes.js';
import { findPublishedTerms, readTerms } from './repository.js';

/**
 * The terms of use for readers without JavaScript (Slice 38), on the way of
 * the imprint and the privacy policy (legal/page.ts): the server puts the
 * version into the built `index.html`, with the day it takes effect, its
 * PDFs, the version announced next and the earlier ones (`?fassung=N`).
 */

const WORDS: Record<
  Locale,
  {
    title: string;
    version: string;
    effective: string;
    pdf: Record<Locale, string>;
    upcoming: string;
    read: string;
    earlier: string;
    missing: string;
    unknown: string;
    back: string;
    legal: Record<(typeof LEGAL_PAGES)[number], string>;
  }
> = {
  de: {
    title: 'Nutzungsbedingungen',
    version: 'Fassung',
    effective: 'gültig ab',
    pdf: { de: 'PDF (Deutsch)', en: 'PDF (English)' },
    upcoming: 'Neue Fassung {version} gilt ab {date}.',
    read: 'Fassung {version} lesen',
    earlier: 'Alle Fassungen',
    missing: 'Für diese Instanz gelten keine Nutzungsbedingungen.',
    unknown: 'Diese Fassung gibt es nicht.',
    back: 'Zu Sevenbowls',
    legal: { imprint: 'Impressum', privacy: 'Datenschutzerklärung' },
  },
  en: {
    title: 'Terms of use',
    version: 'Version',
    effective: 'in force from',
    pdf: { de: 'PDF (Deutsch)', en: 'PDF (English)' },
    upcoming: 'New version {version} takes effect on {date}.',
    read: 'Read version {version}',
    earlier: 'All versions',
    missing: 'This instance has no terms of use.',
    unknown: 'There is no such version.',
    back: 'To Sevenbowls',
    legal: { imprint: 'Imprint', privacy: 'Privacy policy' },
  },
};

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
}

function versionHref(version: number): string {
  return `${TERMS_PATH}?${TERMS_VERSION_PARAM}=${String(version)}`;
}

/** The version a query asks for: `?fassung=N`, or null for the latest. */
export function askedTermsVersion(req: Request): number | null | 'invalid' {
  const asked = req.query[TERMS_VERSION_PARAM];
  if (asked === undefined) return null;
  if (typeof asked !== 'string' || !/^[1-9]\d{0,5}$/.test(asked)) return 'invalid';
  return Number(asked);
}

/** The HTML of the terms page, built into the app's `index.html`. Pure, for the tests. */
export function buildTermsPage(
  shell: string,
  data: TermsPageData,
  legal: LegalAnswer,
  locale: Locale,
  asked: number | null,
): { status: 200 | 404; html: string } {
  const words = WORDS[locale];
  const { answer, shown } = data;
  const parts: string[] = [`<h1>${escapeHtml(words.title)}</h1>`];
  const picked = shown ? pickTermsText(shown, locale) : null;
  if (shown && picked) {
    parts.push(
      `<p class="sb-legal-static__updated">${escapeHtml(
        `${words.version} ${String(shown.version)} · ${words.effective} ${formatDate(shown.effectiveAt, locale)}`,
      )}</p>`,
    );
    const pdfs = LOCALES.filter((language) => shown.texts[language]).map(
      (language) =>
        `<a href="${escapeHtml(termsPdfPath(shown.version, language))}">${escapeHtml(words.pdf[language])}</a>`,
    );
    parts.push(`<p class="sb-legal-static__pdf">${pdfs.join(' · ')}</p>`);
    const next = answer.upcoming;
    if (next && next.version !== shown.version) {
      parts.push(upcomingNotice(next, locale));
    }
    parts.push(
      `<div class="sb-legal-static__text" lang="${picked.locale}">${renderMarkdown(picked.text)}</div>`,
    );
  } else {
    parts.push(`<p>${escapeHtml(asked === null ? words.missing : words.unknown)}</p>`);
  }
  if (answer.versions.length > 1) {
    const items = answer.versions.map(
      (ref) =>
        `<li><a href="${versionHref(ref.version)}">${escapeHtml(
          `${words.version} ${String(ref.version)} · ${words.effective} ${formatDate(ref.effectiveAt, locale)}`,
        )}</a></li>`,
    );
    parts.push(`<h2>${escapeHtml(words.earlier)}</h2><ul>${items.join('')}</ul>`);
  }
  const links = [`<a href="/">${escapeHtml(words.back)}</a>`];
  for (const page of LEGAL_PAGES) {
    const found = pickLegal(legal[page], locale);
    if (found === null) continue;
    const href = found.kind === 'url' ? found.url : LEGAL_PATHS[page];
    links.push(`<a href="${escapeHtml(href)}">${escapeHtml(words.legal[page])}</a>`);
  }
  parts.push(`<nav class="sb-legal-static__links">${links.join(' · ')}</nav>`);

  const html = fillShell(shell, {
    locale,
    title: words.title,
    main: parts.join(''),
    dataId: TERMS_DATA_ID,
    data,
  });
  return { status: shown && picked ? 200 : 404, html };
}

function upcomingNotice(next: TermsVersion, locale: Locale): string {
  const words = WORDS[locale];
  const summary = next.summaries[locale] ?? next.summaries[locale === 'de' ? 'en' : 'de'] ?? '';
  const parts = [
    `<p><strong>${escapeHtml(
      fill(words.upcoming, {
        version: String(next.version),
        date: formatDate(next.effectiveAt, locale),
      }),
    )}</strong></p>`,
  ];
  if (summary) parts.push(renderMarkdown(summary));
  parts.push(
    `<p><a href="${versionHref(next.version)}">${escapeHtml(
      fill(words.read, { version: String(next.version) }),
    )}</a></p>`,
  );
  return `<aside class="sb-legal-static__notice">${parts.join('')}</aside>`;
}

/** What the page carries for a query: the answer and the version it shows. */
export async function termsPageData(
  db: Queryable,
  asked: number | null,
  now: Date = new Date(),
): Promise<TermsPageData> {
  const answer: TermsAnswer = await readTerms(db, now);
  let shown = shownTermsVersion(answer, asked);
  if (shown === null && asked !== null) shown = await findPublishedTerms(db, asked);
  return { answer, shown };
}

/** Answers GET or HEAD on `/nutzungsbedingungen`. */
export async function sendTermsPage(
  req: Request,
  res: Response,
  db: Queryable,
  shell: () => string,
): Promise<void> {
  const locale = legalLocaleOf(req);
  const asked = askedTermsVersion(req);
  const data =
    asked === 'invalid'
      ? { ...(await termsPageData(db, null)), shown: null }
      : await termsPageData(db, asked);
  res.set('Cache-Control', 'no-cache');
  res.vary('Accept-Language');
  const built = buildTermsPage(
    shell(),
    data,
    await readLegal(db),
    locale,
    asked === 'invalid' ? -1 : asked,
  );
  res.status(built.status).type('html').send(built.html);
}
