/**
 * The areas of the family app (Notes/sevenbowls-plan.md §2.9), in the order of
 * the navigation. A plain module (its one import is the shared package, built
 * before the app), because two places read it: the router, and the service
 * worker's navigation allowlist in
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

/**
 * The parts of the dishes area (Slice 11), as tabs: the dishes at
 * `/dishes`, the catalogue below it. The service worker's allowlist covers
 * them with the area's prefix.
 */
export const DISHES_TABS = ['dishes', 'ingredients', 'categories'] as const;

export type DishesTab = (typeof DISHES_TABS)[number];

/** Where a part of the dishes area lives, e.g. `/dishes/ingredients`. */
export function dishesTabPath(tab: DishesTab): string {
  return tab === 'dishes' ? areaPath('dishes') : `${areaPath('dishes')}/${tab}`;
}

/**
 * A dish's own page (Slice 12), below the area but outside its tabs.
 * `?edit=1` opens it in the form, as right after creating it.
 */
export function dishPath(id: string): string {
  return `${areaPath('dishes')}/${id}`;
}

/**
 * The family's trash (Slice 15), a page below the family's own, for its
 * family admins. The service worker's allowlist covers it with the area's prefix.
 */
export const TRASH_PATH = `${areaPath('family')}/trash`;

/**
 * Where a family admin answers new terms of use for the family (Slice 39):
 * the gate once they apply, the link of the announcement mail and of the
 * family page before. The service worker's allowlist covers it with the
 * area's prefix.
 */
export const TERMS_DECISION_PATH = `${areaPath('family')}/terms`;

/**
 * The family's meals (Slice 16), a page below the week plan, for everyone who
 * plans. The service worker's allowlist covers it with the area's prefix.
 */
export const MEAL_SLOTS_PATH = `${areaPath('plan')}/meals`;

/** The week plan opened at a week, named by its Monday (Slice 17). */
export function planWeekPath(monday: string): string {
  return `${areaPath('plan')}?week=${monday}`;
}

/** The shopping opened at a list (Slice 19). */
export function shoppingListPath(id: string): string {
  return `${areaPath('shopping')}?list=${id}`;
}

/**
 * From the week plan to a shopping list (Slice 19), a page below the shopping;
 * `?from=…&to=…` names the days. The service worker's allowlist covers it with
 * the area's prefix.
 */
export const SHOPPING_FROM_PLAN_PATH = `${areaPath('shopping')}/from-plan`;

/** The first page after `/` — the week plan is the start (§2.9). */
export const START_PATH = areaPath('plan');

/**
 * The public legal pages (Notes/sevenbowls-plan.md §2.5.2). Defined in the
 * shared package since Slice 36, because the server renders them too.
 */
export { LEGAL_PATHS } from '@sevenbowls/shared';

/** The terms of use (Slice 38), versioned; rendered by the server too. */
export { TERMS_PATH } from '@sevenbowls/shared';

/**
 * The pages of one family before sign-in (Slice 6): its sign-in page and the
 * page an invitation link opens. The only paths that carry the family's slug.
 */
export const FAMILY_PAGES = ['login', 'invite'] as const;

export type FamilyPage = (typeof FAMILY_PAGES)[number];

/** The path of a family page, e.g. `/f/mueller/login`. */
export function familyPath(slug: string, page: FamilyPage): string {
  return `/f/${slug}/${page}`;
}

/** The same as a pattern, for the service worker's allowlist. */
export const FAMILY_PATH_PATTERN = new RegExp(`^/f/[a-z0-9-]+/(${FAMILY_PAGES.join('|')})$`);

/**
 * The signed-in member's own page, outside the main navigation (Slice 8,
 * decided 2026-12-18): reached by the round button with their initials.
 */
export const PROFILE_PATH = '/profile';

/**
 * Where the app leads without a session when it knows no family: neither one
 * this device signed in to before, nor a default of the instance. It only
 * asks for the family's link — the app has no list of families to offer.
 */
export const WELCOME_PATH = '/welcome';

/**
 * Where a new family registers itself (Slice 10), linked from the welcome
 * page while the instance offers it. The confirmation link of the mail opens
 * it with its token in the fragment.
 */
export const REGISTER_PATH = '/register';
