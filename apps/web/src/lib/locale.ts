import { DEFAULT_LOCALE, isLocale, type Locale } from '@sevenbowls/shared';

import { i18n } from './i18n';

/**
 * Where the language chosen in the footer is kept on this device: the choice
 * before sign-in, where there is no profile, and the last profile language
 * seen here, so the next visit starts in it before the session is known.
 */
export const LOCALE_STORAGE_KEY = 'sevenbowls.locale';

/**
 * The language of the family last seen on this device (Slice 11a). Kept apart
 * from the device's own choice: it is only a hint, so the next start begins
 * in the family's language before the session is known, and it never stands
 * in front of a choice made here.
 */
export const FAMILY_LOCALE_STORAGE_KEY = 'sevenbowls.familyLocale';

/**
 * The language at startup, from the first source that names one Sevenbowls
 * supports: the choice stored on this device → the language of the family
 * (Slice 11a) → the browser's languages (by primary subtag, so `en-AU` reads
 * as `en`) → German. Once a session is there, its profile language goes in
 * front ({@link applySessionLocale}).
 */
export function resolveLocale(input: {
  stored: string | null;
  family?: string | null;
  browser: readonly string[];
}): Locale {
  const candidates = [
    input.stored,
    input.family,
    ...input.browser.map((tag) => tag.split('-')[0]?.toLowerCase()),
  ];
  return candidates.find(isLocale) ?? DEFAULT_LOCALE;
}

/** A stored value; null when there is none or storage is unavailable (private mode). */
function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Without storage the value lasts until the page is reloaded; nothing else breaks.
  }
}

function readStoredLocale(): string | null {
  return readStored(LOCALE_STORAGE_KEY);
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
    resolveLocale({
      stored: readStoredLocale(),
      family: readStored(FAMILY_LOCALE_STORAGE_KEY),
      browser: window.navigator.languages ?? [],
    });
}

function show(locale: Locale): void {
  i18n.global.locale.value = locale;
  writeStored(LOCALE_STORAGE_KEY, locale);
}

type LocaleListener = (locale: Locale) => void;
let chosen: LocaleListener | null = null;

/**
 * Who hears of a language chosen by hand. The family app saves it to the
 * profile while signed in (decided 2026-12-18); the admin area registers
 * nothing — this module must not know the family API, the admin bundle
 * loads it too.
 */
export function onLocaleChosen(listener: LocaleListener | null): void {
  chosen = listener;
}

/** Switches the interface, remembers the choice on this device and tells the listener. */
export function setLocale(locale: Locale): void {
  show(locale);
  chosen?.(locale);
}

/**
 * Takes over the language of a signed-in profile (Slice 9), ahead of the
 * device's choice. `null` — "like this device" — changes nothing; neither
 * does a profile while the dev build's `?lang=` is in force.
 */
export function applyProfileLocale(locale: string | null): void {
  if (!isLocale(locale) || devOverride() !== null) return;
  if (i18n.global.locale.value !== locale) show(locale);
}

/**
 * Takes over the language of a family (Slice 11a) — from the session, the
 * family's login page or an invitation — where nothing closer names one: no
 * choice stored on this device and no dev `?lang=`. It is remembered only as
 * the family hint, never as this device's choice.
 */
export function applyFamilyLocale(locale: string | null | undefined): void {
  if (!isLocale(locale)) return;
  writeStored(FAMILY_LOCALE_STORAGE_KEY, locale);
  if (devOverride() !== null || isLocale(readStoredLocale())) return;
  i18n.global.locale.value = locale;
}

/**
 * The language of a session: the profile's when it names one, else the
 * family's ({@link applyFamilyLocale}).
 */
export function applySessionLocale(profile: string | null, family: string | null): void {
  if (isLocale(profile)) applyProfileLocale(profile);
  else applyFamilyLocale(family);
}
