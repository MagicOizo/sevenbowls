import {
  isLocale,
  LEGAL_PAGES,
  type LegalAnswer,
  type LegalPage,
  pickLegal,
} from '@sevenbowls/shared';
import { ref } from 'vue';

/**
 * The imprint and privacy policy as the API publishes them (`GET
 * /api/v1/legal`, no sign-in). Asked once per page load and shared by the
 * footer and the legal pages; an instance without them is the normal case in
 * a home lab, so a failure counts as "none".
 */
export const legal = ref<LegalAnswer | null>(null);

let pending: Promise<LegalAnswer> | null = null;

/**
 * The id of the JSON block the server puts into a legal page it renders for
 * readers without JavaScript (apps/api/src/legal/page.ts, Slice 36): the same
 * answer as the API's, so the page needs no second request and does not
 * flicker from the server's text to "loading" and back.
 */
export const LEGAL_DATA_ID = 'sb-legal';

/** The answer the server put into the page, if it did. */
function answerInPage(): LegalAnswer | null {
  const block = document.getElementById(LEGAL_DATA_ID);
  if (block === null) return null;
  try {
    const body: unknown = JSON.parse(block.textContent ?? '');
    return isLegalAnswer(body) ? body : null;
  } catch {
    return null;
  }
}

/** Loads the legal pages, once; later calls get the same answer. */
export function loadLegal(): Promise<LegalAnswer> {
  const inPage = pending === null ? answerInPage() : null;
  if (inPage !== null) {
    legal.value = inPage;
    pending = Promise.resolve(inPage);
  }
  pending ??= fetch('/api/v1/legal', { headers: { Accept: 'application/json' } })
    .then(async (response) => {
      const body: unknown = response.ok ? await response.json() : null;
      return isLegalAnswer(body) ? body : empty();
    })
    .catch(empty)
    .then((answer) => {
      legal.value = answer;
      return answer;
    });
  return pending;
}

/** The shape the footer relies on; anything else (a proxy's error page) counts as none. */
function isLegalAnswer(body: unknown): body is LegalAnswer {
  if (typeof body !== 'object' || body === null) return false;
  const { imprint, privacy } = body as Partial<Record<string, unknown>>;
  return (
    typeof imprint === 'object' &&
    imprint !== null &&
    typeof privacy === 'object' &&
    privacy !== null
  );
}

function empty(): LegalAnswer {
  return { imprint: {}, privacy: {} };
}

/** Asks again, after the admin area changed the pages. */
export function reloadLegal(): Promise<LegalAnswer> {
  pending = null;
  return loadLegal();
}

/** Forgets the answer (tests). */
export function resetLegal(): void {
  pending = null;
  legal.value = null;
}

/** A legal page to link to: kept as a link elsewhere (`url`), or our own page (`url` null). */
export interface LegalLink {
  page: LegalPage;
  url: string | null;
}

/**
 * The legal pages the instance has, in the language shown (else the other
 * one, as `pickLegal` decides) — for the footers of both front ends.
 */
export function legalLinks(answer: LegalAnswer | null, language: string): LegalLink[] {
  if (answer === null) return [];
  const locale = isLocale(language) ? language : 'de';
  return LEGAL_PAGES.flatMap((page) => {
    const content = pickLegal(answer[page], locale);
    if (content === null) return [];
    return [{ page, url: content.kind === 'url' ? content.url : null }];
  });
}
