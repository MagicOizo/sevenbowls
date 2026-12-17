import { createI18n } from 'vue-i18n';

import de from '../locales/de.json';
import en from '../locales/en.json';

/**
 * The UI's text catalogues. German is the source language: `de.json` is the
 * schema `en.json` is checked against, so a missing key fails the type check
 * instead of showing up as a raw key.
 *
 * For now only the design-system components read from it, and the language
 * stays German. Language detection, the remaining catalogues and the lint
 * rule against text in templates follow with the SPA shell (Slice 4,
 * Notes/sevenbowls-plan.md §3).
 */
export type MessageSchema = typeof de;

declare module 'vue-i18n' {
  // Types `t('…')` against the German catalogue — an unknown key does not compile.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface DefineLocaleMessage extends MessageSchema {}
}

export const i18n = createI18n<[MessageSchema], 'de' | 'en', false>({
  legacy: false,
  locale: 'de',
  fallbackLocale: 'de',
  messages: { de, en },
});
