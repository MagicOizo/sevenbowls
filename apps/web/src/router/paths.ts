/**
 * The areas of the family app (Notes/sevenbowls-plan.md §2.9), in the order of
 * the navigation. A plain module without imports, because two places read
 * it: the router, and the service worker's navigation allowlist in
 * vite.config.ts — only these paths (and `/`) are answered from the cached
 * app shell, every other navigation goes to the network.
 *
 * The family is not in the path: it comes from the session, as in the API
 * (decided 2026-12-17). Only the login page will carry the family's slug.
 */
export const AREAS = ['plan', 'dishes', 'shopping', 'fridge', 'family'] as const;

export type Area = (typeof AREAS)[number];

/** Where an area lives: its name is its path. */
export function areaPath(area: Area): string {
  return `/${area}`;
}

/** The first page after `/` — the week plan is the start (§2.9). */
export const START_PATH = areaPath('plan');

/**
 * The public legal pages (Notes/sevenbowls-plan.md §2.5.2): fixed German paths,
 * as German law asks for them, in either language of the app. Reachable
 * without sign-in, and answered from the app shell by the service worker.
 */
export const LEGAL_PATHS = { imprint: '/impressum', privacy: '/datenschutz' } as const;
