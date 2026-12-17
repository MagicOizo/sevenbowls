/**
 * The interface languages (Notes/sevenbowls-plan.md §1.2): German is the source
 * and the fallback, English the second. The web app chooses among them, and
 * the mails (Slice 5) will be written in the same ones.
 */
export const LOCALES = ['de', 'en'] as const;

export type Locale = (typeof LOCALES)[number];

/** The language whenever nothing else names a supported one. */
export const DEFAULT_LOCALE: Locale = 'de';

/** Whether a stored or sent value names one of the languages. */
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}
