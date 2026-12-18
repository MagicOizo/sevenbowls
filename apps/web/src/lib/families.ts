import {
  DEFAULT_FAMILY_THEME,
  type FamilyLoginInfo,
  type FamilyTheme,
  type PublicFamily,
  isFamilySlug,
  isFamilyTheme,
} from '@sevenbowls/shared';

/**
 * The two questions the family app asks before anyone signs in (Slice 6):
 * which family `/` leads to, and whose sign-in page `/f/<slug>/login` is.
 * Both answer with an active family or nothing; a failure (offline, a proxy's
 * error page) counts as nothing too, so the app never gets stuck on them.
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

async function ask(path: string): Promise<unknown> {
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/** The default family of the instance (the home-lab case), or null. */
export async function fetchDefaultFamily(): Promise<PublicFamily | null> {
  const body = await ask('/api/v1/families/default');
  return isPublicFamily(body) ? { slug: body.slug, name: body.name, theme: themeIn(body) } : null;
}

/**
 * The active family with this slug, or null, with the ways its login page
 * offers (Slice 8): a sign-in code only when the instance can mail one.
 */
export async function fetchFamilyBySlug(slug: string): Promise<FamilyLoginInfo | null> {
  if (!isFamilySlug(slug)) return null;
  const body = await ask(`/api/v1/families/by-slug/${encodeURIComponent(slug)}`);
  if (!isPublicFamily(body)) return null;
  const { mailSignIn } = body as Partial<FamilyLoginInfo>;
  return {
    slug: body.slug,
    name: body.name,
    theme: themeIn(body),
    mailSignIn: mailSignIn === true,
  };
}
