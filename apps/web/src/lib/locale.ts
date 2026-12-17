import { DEFAULT_LOCALE, isLocale, type Locale } from '@sevenbowls/shared';

import { i18n } from './i18n';

/**
 * Where the language chosen in the footer is kept. Until the profile can store
 * it (Slice 9) this is the only way to keep a choice — also on pages before
 * sign-in, where there is no profile at all.
 */
export const LOCALE_STORAGE_KEY = 'sevenbowls.locale';

/**
 * The language, from the first source that names one Sevenbowls supports:
 * the choice made in the footer → the browser's languages (by primary subtag,
 * so `en-AU` reads as `en`) → German. The profile setting (Slice 9) will go
 * in front.
 */
export function resolveLocale(input: {
  stored: string | null;
  browser: readonly string[];
}): Locale {
  const candidates = [
    input.stored,
    ...input.browser.map((tag) => tag.split('-')[0]?.toLowerCase()),
  ];
  return candidates.find(isLocale) ?? DEFAULT_LOCALE;
}

/** The stored choice; null when there is none or storage is unavailable (private mode). */
function readStoredLocale(): string | null {
  try {
    return window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * The dev build alone takes `?lang=en` on the page it is loaded with, ahead of
 * every other source, so a screen can be looked at in another language without
 * touching the stored choice (as in eunomia).
 */
function devOverride(): Locale | null {
  if (!import.meta.env.DEV) return null;
  const lang = new URLSearchParams(window.location.search).get('lang');
  return isLocale(lang) ? lang : null;
}

/** Sets the interface language at startup. */
export function initLocale(): void {
  i18n.global.locale.value =
    devOverride() ??
    resolveLocale({ stored: readStoredLocale(), browser: window.navigator.languages ?? [] });
}

/** Switches the interface and remembers the choice for the next visit. */
export function setLocale(locale: Locale): void {
  i18n.global.locale.value = locale;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Without storage the choice lasts until the page is reloaded; nothing else breaks.
  }
}
