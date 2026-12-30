import { readFileSync } from 'node:fs';

import {
  isLocale,
  LEGAL_PAGES,
  LEGAL_PATHS,
  type LegalAnswer,
  type LegalPage,
  type Locale,
  pickLegal,
  TERMS_PATH,
} from '@sevenbowls/shared';
import { renderMarkdown } from '@sevenbowls/shared/markdown';
import type { Request, Response } from 'express';

import type { Queryable } from '../db/pool.js';
import { readTerms } from '../terms/repository.js';
import { readLegal } from './routes.js';

/**
 * The legal pages for readers without JavaScript (Slice 36, operating notes
 * of 2026-12-30): a checker for imprints, a crawler, an archive, a text
 * browser or a browser whose bundle did not load must still find the imprint
 * "ständig verfügbar" (§ 5 DDG). The server puts the text into the built
 * `index.html` itself: title, `lang`, and the page inside `<div id="app">`.
 * With JavaScript Vue mounts over it and everything is as before; the same
 * answer as `GET /api/v1/legal` rides along as a JSON block, which the app
 * reads instead of asking again, so nothing flickers.
 *
 * Rendered with the app's own Markdown function (`@sevenbowls/shared/markdown`):
 * no raw HTML, checked links, no images. The JSON block is data, not a
 * script, so the CSP stays as it is.
 */

/** The legal page a path names, or null. */
export function legalPageOf(path: string): LegalPage | null {
  return LEGAL_PAGES.find((page) => LEGAL_PATHS[page] === path) ?? null;
}

const WORDS: Record<
  Locale,
  {
    title: Record<LegalPage, string>;
    missing: Record<LegalPage, string>;
    updated: string;
    back: string;
    terms: string;
  }
> = {
  de: {
    title: { imprint: 'Impressum', privacy: 'Datenschutzerklärung' },
    missing: {
      imprint: 'Für diese Instanz ist kein Impressum hinterlegt.',
      privacy: 'Für diese Instanz ist keine Datenschutzerklärung hinterlegt.',
    },
    updated: 'Zuletzt geändert am',
    back: 'Zu Sevenbowls',
    terms: 'Nutzungsbedingungen',
  },
  en: {
    title: { imprint: 'Imprint', privacy: 'Privacy policy' },
    missing: {
      imprint: 'This instance has no imprint.',
      privacy: 'This instance has no privacy policy.',
    },
    updated: 'Last changed on',
    back: 'To Sevenbowls',
    terms: 'Terms of use',
  },
};

/** The id of the JSON block `loadLegal` (apps/web/src/lib/legal.ts) reads. */
export const LEGAL_DATA_ID = 'sb-legal';

/**
 * The language of the page: `?lang=` if it names one, else what the browser
 * asks for, else German — the source language of the app.
 */
export function legalLocaleOf(req: Request): Locale {
  const asked = req.query.lang;
  if (typeof asked === 'string' && isLocale(asked)) return asked;
  const accepted = req.acceptsLanguages('de', 'en');
  return accepted === 'en' ? 'en' : 'de';
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * JSON safe inside `<script type="application/json">`: no `<` at all, so
 * neither `</script>` nor `<!--` can end or bend the block.
 */
export function jsonForHtml(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

export function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
    dateStyle: 'long',
    timeZone: 'Europe/Berlin',
  }).format(new Date(iso));
}

/** What the page shows, and with which status. */
export interface LegalPageAnswer {
  status: 200 | 404;
  html: string;
}

/**
 * The HTML of one legal page, built into the app's `index.html`. Pure, for
 * the tests; `sendLegalPage` does the reading and the answering.
 */
export function buildLegalPage(
  shell: string,
  answer: LegalAnswer,
  page: LegalPage,
  locale: Locale,
  /** Whether terms of use are published: the page links them too. */
  terms = false,
): LegalPageAnswer {
  const words = WORDS[locale];
  const content = pickLegal(answer[page], locale);
  const title = words.title[page];

  const parts: string[] = [`<h1>${escapeHtml(title)}</h1>`];
  if (content?.kind === 'text') {
    parts.push(
      `<p class="sb-legal-static__updated">${escapeHtml(words.updated)} ${escapeHtml(formatDate(content.updatedAt, locale))}</p>`,
      `<div class="sb-legal-static__text" lang="${content.locale}">${renderMarkdown(content.text)}</div>`,
    );
  } else {
    // A link is answered with a redirect before this; only "missing" lands here.
    parts.push(`<p>${escapeHtml(words.missing[page])}</p>`);
  }
  const links = [`<a href="/">${escapeHtml(words.back)}</a>`];
  for (const other of LEGAL_PAGES) {
    if (other === page) continue;
    const found = pickLegal(answer[other], locale);
    if (found === null) continue;
    const href = found.kind === 'url' ? found.url : LEGAL_PATHS[other];
    links.push(`<a href="${escapeHtml(href)}">${escapeHtml(words.title[other])}</a>`);
  }
  if (terms) links.push(`<a href="${TERMS_PATH}">${escapeHtml(words.terms)}</a>`);
  parts.push(`<nav class="sb-legal-static__links">${links.join(' · ')}</nav>`);

  const html = fillShell(shell, {
    locale,
    title,
    main: parts.join(''),
    dataId: LEGAL_DATA_ID,
    data: answer,
  });
  return { status: content === null ? 404 : 200, html };
}

/**
 * The app's `index.html` with a static page in it: title, `lang`, the page
 * inside `<div id="app">`, and the data the app reads instead of asking again.
 */
export function fillShell(
  shell: string,
  page: { locale: Locale; title: string; main: string; dataId: string; data: unknown },
): string {
  const main = `<main class="sb-legal-static">${page.main}</main>`;
  const data = `<script type="application/json" id="${page.dataId}">${jsonForHtml(page.data)}</script>`;
  return shell
    .replace(/<html lang="[^"]*"/, `<html lang="${page.locale}"`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(page.title)} · Sevenbowls</title>`)
    .replace('<div id="app"></div>', `<div id="app">${main}</div>${data}`);
}

/**
 * Reads the shell once: it is the build's own file and does not change while
 * the server runs. A missing file is an error at the first request, not at
 * start, as with `sendFile` before.
 */
export function legalShellReader(indexPath: string): () => string {
  let shell: string | null = null;
  return () => (shell ??= readFileSync(indexPath, 'utf8'));
}

/** Answers GET or HEAD on a legal page. */
export async function sendLegalPage(
  req: Request,
  res: Response,
  db: Queryable,
  shell: () => string,
  page: LegalPage,
): Promise<void> {
  const answer = await readLegal(db);
  const locale = legalLocaleOf(req);
  // Always asked again, like /api/v1/legal, so a corrected imprint shows at once.
  res.set('Cache-Control', 'no-cache');
  res.vary('Accept-Language');
  const content = pickLegal(answer[page], locale);
  if (content?.kind === 'url') {
    res.redirect(302, content.url);
    return;
  }
  const terms = await readTerms(db);
  const built = buildLegalPage(shell(), answer, page, locale, terms.versions.length > 0);
  res.status(built.status).type('html').send(built.html);
}
