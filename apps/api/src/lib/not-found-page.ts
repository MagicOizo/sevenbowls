import { createHash } from 'node:crypto';

import type { Locale } from '@sevenbowls/shared';

import { escapeHtml } from '../legal/page.js';

/**
 * The 404 a browser sees (Slice 43, operating notes of 2026-12-31): before
 * this, `/admin/` outside the admin networks showed the raw JSON envelope.
 * One page for every 404 that is not an API's, so an address the admin gate
 * turns away sees exactly what an unknown path gets (admin/gate.ts).
 *
 * Self-contained on purpose: no script, no file of the web build. It works
 * the same on the admin host (which serves none of the family app's files),
 * without a build and in the tests. Its one style block is allowed by its
 * hash in a CSP of its own, so nothing inline is allowed beyond it.
 */

/** Paprika, light and dark (apps/web/src/design-system/tokens.css). */
const STYLE = [
  ':root{color-scheme:light dark;--bg:#f4e9da;--surface:#fffaf3;--text:#2a1a15;--muted:#6c554c;--link:#93281b}',
  '@media (prefers-color-scheme:dark){:root{--bg:#1b1312;--surface:#291d1b;--text:#f5e6de;--muted:#c9b0a6;--link:#f4a491}}',
  'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--text);font-family:system-ui,sans-serif;line-height:1.5}',
  'main{max-width:28rem;margin:1rem;padding:2rem;background:var(--surface);border-radius:1rem;text-align:center}',
  'h1{margin:0 0 .5rem;font-size:1.5rem}',
  'p{margin:0 0 1.5rem;color:var(--muted)}',
  'a{color:var(--link);font-weight:600}',
].join('');

const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

/** The CSP of the page: nothing but its own style block. */
export const NOT_FOUND_CSP = [
  "default-src 'none'",
  `style-src 'sha256-${STYLE_HASH}'`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const WORDS: Record<Locale, { title: string; text: string; home: string }> = {
  de: {
    title: 'Seite nicht gefunden',
    text: 'Diese Seite gibt es nicht.',
    home: 'Zur Startseite',
  },
  en: {
    title: 'Page not found',
    text: 'This page does not exist.',
    home: 'To the start page',
  },
};

/** The HTML of the page, in one language, linking `homeUrl`. */
export function buildNotFoundPage(locale: Locale, homeUrl: string): string {
  const words = WORDS[locale];
  return [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${escapeHtml(words.title)} · Sevenbowls</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${escapeHtml(words.title)}</h1>`,
    `<p>${escapeHtml(words.text)}</p>`,
    `<a href="${escapeHtml(homeUrl)}">${escapeHtml(words.home)}</a>`,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
