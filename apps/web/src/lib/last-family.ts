import { isFamilySlug } from '@sevenbowls/shared';

/**
 * The family this device signed in to last (Slice 8, decided 2026-12-18).
 * Without a session the app leads to its login page; without one remembered,
 * to the instance's default family, and else to a page that asks for the
 * family's link. Only the slug is kept — nothing about the person.
 */
export const FAMILY_STORAGE_KEY = 'sevenbowls.family';

/** The remembered slug, or null (none, malformed, or storage unavailable). */
export function lastFamily(): string | null {
  try {
    const slug = window.localStorage.getItem(FAMILY_STORAGE_KEY);
    return isFamilySlug(slug) ? slug : null;
  } catch {
    return null;
  }
}

/** Remembers the family of a sign-in. */
export function rememberFamily(slug: string): void {
  try {
    window.localStorage.setItem(FAMILY_STORAGE_KEY, slug);
  } catch {
    // Private mode: the next visit goes by the default family instead.
  }
}
