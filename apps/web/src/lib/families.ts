import { type PublicFamily, isFamilySlug } from '@sevenbowls/shared';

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

async function ask(path: string): Promise<PublicFamily | null> {
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return isPublicFamily(body) ? body : null;
  } catch {
    return null;
  }
}

/** The default family of the instance (the home-lab case), or null. */
export function fetchDefaultFamily(): Promise<PublicFamily | null> {
  return ask('/api/v1/families/default');
}

/** The active family with this slug, or null. */
export function fetchFamilyBySlug(slug: string): Promise<PublicFamily | null> {
  if (!isFamilySlug(slug)) return Promise.resolve(null);
  return ask(`/api/v1/families/by-slug/${encodeURIComponent(slug)}`);
}
