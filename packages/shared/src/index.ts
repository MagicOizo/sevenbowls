/**
 * What apps/api and apps/web have to agree on (Notes/sevenbowls-plan.md §2.2):
 * names, codes and rules both sides use the same way. Things only one side
 * decides do not belong here.
 */

/** The product name as both sides show it, e.g. in the version answer and the page title. */
export const PRODUCT_NAME = 'Sevenbowls';

/**
 * The colour themes a family can choose from (Notes/sevenbowls-plan.md §2.9). The
 * web app sets the name as `data-theme` on the root element; the family
 * settings store it. The values live in apps/web/src/design-system/tokens.css.
 */
export const FAMILY_THEMES = ['paprika', 'terrakotta', 'olive'] as const;

export type FamilyTheme = (typeof FAMILY_THEMES)[number];

/** The theme of a family that has chosen none, of the admin area and of pages before sign-in. */
export const DEFAULT_FAMILY_THEME: FamilyTheme = 'paprika';

/** Whether a stored or sent value names one of the themes. */
export function isFamilyTheme(value: unknown): value is FamilyTheme {
  return typeof value === 'string' && (FAMILY_THEMES as readonly string[]).includes(value);
}

export * from './admins.js';
export * from './errors.js';
export * from './families.js';
export * from './locales.js';
export * from './login.js';
export * from './permissions.js';
export * from './settings.js';
