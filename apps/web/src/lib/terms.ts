import {
  TERMS_DATA_ID,
  type TermsAnswer,
  type TermsPageData,
  type TermsVersion,
} from '@sevenbowls/shared';
import { ref } from 'vue';

/**
 * The terms of use as the API publishes them (`GET /api/v1/terms`, no
 * sign-in; Slice 38): the version in force, the one announced and the list.
 * Asked once per page load and shared by the footers, the terms page and the
 * forms that ask for the agreement. Without terms (a home lab) or when the
 * request fails, the answer is "none".
 */
export const terms = ref<TermsAnswer | null>(null);

let pending: Promise<TermsAnswer> | null = null;

/** What the server put into the prerendered page, if it did. */
export function termsPageData(): TermsPageData | null {
  const block = document.getElementById(TERMS_DATA_ID);
  if (block === null) return null;
  try {
    const body = JSON.parse(block.textContent ?? '') as Partial<TermsPageData> | null;
    return body && isTermsAnswer(body.answer)
      ? { answer: body.answer, shown: body.shown ?? null }
      : null;
  } catch {
    return null;
  }
}

/** Loads the terms, once; later calls get the same answer. */
export function loadTerms(): Promise<TermsAnswer> {
  const inPage = pending === null ? termsPageData() : null;
  if (inPage !== null) {
    terms.value = inPage.answer;
    pending = Promise.resolve(inPage.answer);
  }
  pending ??= fetch('/api/v1/terms', { headers: { Accept: 'application/json' } })
    .then(async (response) => {
      const body: unknown = response.ok ? await response.json() : null;
      return isTermsAnswer(body) ? body : empty();
    })
    .catch(empty)
    .then((answer) => {
      terms.value = answer;
      return answer;
    });
  return pending;
}

/** Asks again: after a 409 `terms_changed`, or after publishing in the admin area. */
export function reloadTerms(): Promise<TermsAnswer> {
  pending = null;
  return loadTerms();
}

/** Forgets the answer (tests). */
export function resetTerms(): void {
  pending = null;
  terms.value = null;
}

/** One published version, e.g. an earlier one for the archive; null if there is none. */
export async function fetchTermsVersion(version: number): Promise<TermsVersion | null> {
  try {
    const response = await fetch(`/api/v1/terms/${String(version)}`, {
      headers: { Accept: 'application/json' },
    });
    return response.ok ? ((await response.json()) as TermsVersion) : null;
  } catch {
    return null;
  }
}

function isTermsAnswer(body: unknown): body is TermsAnswer {
  if (typeof body !== 'object' || body === null) return false;
  const { current, upcoming, versions } = body as Partial<Record<string, unknown>>;
  return (
    (current === null || typeof current === 'object') &&
    (upcoming === null || typeof upcoming === 'object') &&
    Array.isArray(versions)
  );
}

function empty(): TermsAnswer {
  return { current: null, upcoming: null, versions: [] };
}
