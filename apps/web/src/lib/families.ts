import {
  DEFAULT_FAMILY_THEME,
  type FamilyLoginInfo,
  DEFAULT_LOCALE,
  type FamilyTheme,
  type Locale,
  type PublicFamily,
  isFamilySlug,
  isFamilyTheme,
  isLocale,
} from '@sevenbowls/shared';

/**
 * The two questions the family app asks before anyone signs in (Slice 6):
 * which family `/` leads to, and whose sign-in page `/f/<slug>/login` is.
 * Both answer with an active family or nothing. For `/` a failure (offline,
 * a proxy's error page) counts as nothing too, so the app never gets stuck
 * there; the login page tells a failure from a missing family.
 */

function isPublicFamily(body: unknown): body is PublicFamily {
  if (typeof body !== 'object' || body === null) return false;
  const { slug, name } = body as Partial<Record<string, unknown>>;
  return isFamilySlug(slug) && typeof name === 'string' && name !== '';
}

/** The theme an answer names; the default for anything else (an older server, say). */
function themeIn(body: unknown): FamilyTheme {
  const { theme } = body as Partial<Record<string, unknown>>;
  return isFamilyTheme(theme) ? theme : DEFAULT_FAMILY_THEME;
}

function localeIn(body: unknown): Locale {
  const { locale } = body as Partial<Record<string, unknown>>;
  return isLocale(locale) ? locale : DEFAULT_LOCALE;
}

/** The family could not be asked about: offline, a server error, a proxy's page. */
export const UNAVAILABLE = 'unavailable';

/**
 * The answer's body; null for a 404 — the one answer that means "no such
 * family" — and {@link UNAVAILABLE} for everything else that went wrong.
 */
async function ask(path: string): Promise<unknown> {
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' } });
    if (response.status === 404) return null;
    if (!response.ok) return UNAVAILABLE;
    return (await response.json()) as unknown;
  } catch {
    return UNAVAILABLE;
  }
}

/** The default family of the instance (the home-lab case), or null. */
export async function fetchDefaultFamily(): Promise<PublicFamily | null> {
  const body = await ask('/api/v1/families/default');
  return isPublicFamily(body)
    ? { slug: body.slug, name: body.name, theme: themeIn(body), locale: localeIn(body) }
    : null;
}

/**
 * The active family with this slug, with the ways its login page offers
 * (Slice 8): a sign-in code only when the instance can mail one, a provider
 * button when the family has one (Slice 26), and whether code and passkey
 * are closed (Slice 28) — only with a button, so a malformed answer never
 * leaves a page without a way in. Null when
 * there is no such family; {@link UNAVAILABLE} when the server could not say
 * — a page must not call a family missing because the API is down (fixed
 * 2026-12-18).
 */
export async function fetchFamilyBySlug(
  slug: string,
): Promise<FamilyLoginInfo | null | typeof UNAVAILABLE> {
  if (!isFamilySlug(slug)) return null;
  const body = await ask(`/api/v1/families/by-slug/${encodeURIComponent(slug)}`);
  if (body === null) return null;
  if (!isPublicFamily(body)) return UNAVAILABLE;
  const { mailSignIn, oidc, localSignIn } = body as Partial<FamilyLoginInfo>;
  const button = oidcButtonIn(oidc);
  return {
    slug: body.slug,
    name: body.name,
    theme: themeIn(body),
    locale: localeIn(body),
    mailSignIn: mailSignIn === true,
    oidc: button,
    localSignIn: localSignIn !== false || button === null,
  };
}

/** The provider button as the API sent it (Slice 26); anything malformed means none. */
function oidcButtonIn(value: unknown): FamilyLoginInfo['oidc'] {
  if (typeof value !== 'object' || value === null) return null;
  const { label } = value as { label?: unknown };
  return { label: typeof label === 'string' && label !== '' ? label : null };
}
