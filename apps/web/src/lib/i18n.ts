import { DEFAULT_LOCALE, type Locale } from '@sevenbowls/shared';
import { watch } from 'vue';
import { createI18n } from 'vue-i18n';

import type adminDe from '../admin/locales/de.json';
import de from '../locales/de.json';
import en from '../locales/en.json';

/**
 * The UI's text catalogues. German is the source language: `de.json` is the
 * schema `en.json` is checked against, so a missing key fails the type check
 * instead of showing up as a raw key.
 *
 * The admin area has catalogues of its own (src/admin/locales), merged in by
 * its entry point only: the family bundle must not even name the admin area
 * (Notes/sevenbowls-plan.md §2.5.1). Its schema is imported as a type, which
 * leaves nothing in the bundle.
 */
export type MessageSchema = typeof de & typeof adminDe;

declare module 'vue-i18n' {
  // Types `t('…')` against the German catalogue — an unknown key does not compile.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface DefineLocaleMessage extends MessageSchema {}
}

export const i18n = createI18n<[typeof de], Locale, false>({
  legacy: false,
  // German until lib/locale.ts has resolved the real choice at startup — and
  // for good in the tests, which never run that resolution.
  locale: DEFAULT_LOCALE,
  fallbackLocale: DEFAULT_LOCALE,
  messages: { de, en },
});

// Screen readers and the browser's hyphenation read the document language.
// (No document in the tests that run under Node, which load this module too.)
watch(
  i18n.global.locale,
  (locale) => {
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  },
  { immediate: true },
);
