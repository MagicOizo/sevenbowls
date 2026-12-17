import { i18n } from '../lib/i18n';
import de from './locales/de.json';
import en from './locales/en.json';

/**
 * Adds the admin area's texts to the shared i18n instance. Only the admin
 * entry point (and its tests) import this module, so the family bundle never
 * contains them (Notes/sevenbowls-plan.md §2.5.1, scripts/check-bundles.ts).
 */
export function installAdminMessages(): void {
  i18n.global.mergeLocaleMessage('de', de);
  i18n.global.mergeLocaleMessage('en', en);
}
