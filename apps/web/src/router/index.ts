import { type Component, watch } from 'vue';
import {
  createRouter,
  createWebHistory,
  type RouteLocation,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type Router,
  type RouteRecordRaw,
} from 'vue-router';

import { type LegalPage, OIDC_ERROR_PARAM } from '@sevenbowls/shared';

import AppLayout from '../layouts/AppLayout.vue';
import AuthLayout from '../layouts/AuthLayout.vue';
import PublicLayout from '../layouts/PublicLayout.vue';
import { fetchDefaultFamily } from '../lib/families';
import { i18n } from '../lib/i18n';
import { lastFamily } from '../lib/last-family';
import { pageSubject } from '../lib/page-subject';
import { ensureSession, session, sessionLost, startedOffline, termsPending } from '../lib/session';
import CategoriesView from '../views/dishes/CategoriesView.vue';
import DishesLayout from '../views/dishes/DishesLayout.vue';
import DishesView from '../views/dishes/DishesView.vue';
import DishView from '../views/dishes/DishView.vue';
import IngredientsView from '../views/dishes/IngredientsView.vue';
import TrashView from '../views/family/TrashView.vue';
import FamilyInviteView from '../views/FamilyInviteView.vue';
import FamilyLoginView from '../views/FamilyLoginView.vue';
import FamilyView from '../views/FamilyView.vue';
import FridgeView from '../views/fridge/FridgeView.vue';
import LegalView from '../views/LegalView.vue';
import TermsDecisionView from '../views/TermsDecisionView.vue';
import TermsView from '../views/TermsView.vue';
import ProfileView from '../views/ProfileView.vue';
import MealSlotsView from '../views/plan/MealSlotsView.vue';
import PlanView from '../views/plan/PlanView.vue';
import RegisterView from '../views/RegisterView.vue';
import ShoppingFromPlanView from '../views/shopping/ShoppingFromPlanView.vue';
import ShoppingView from '../views/shopping/ShoppingView.vue';
import WelcomeView from '../views/WelcomeView.vue';
import {
  areaPath,
  AREAS,
  familyPath,
  LEGAL_PATHS,
  MEAL_SLOTS_PATH,
  PROFILE_PATH,
  REGISTER_PATH,
  SHOPPING_FROM_PLAN_PATH,
  START_PATH,
  TERMS_DECISION_PATH,
  TERMS_PATH,
  TRASH_PATH,
  WELCOME_PATH,
  type Area,
  type DishesTab,
  type FamilyPage,
} from './paths';

/** The pages with a title of their own that are neither an area nor a family's sign-in page. */
type NamedPage =
  | 'profile'
  | 'welcome'
  | 'register'
  | 'trash'
  | 'mealSlots'
  | 'shoppingFromPlan'
  | 'terms'
  | 'termsDecision';

declare module 'vue-router' {
  interface RouteMeta {
    /** The area a page belongs to; names it in the window title. */
    area?: Area;
    /** A part of the dishes area other than the dishes; names it in the window title. */
    dishesTab?: Exclude<DishesTab, 'dishes'>;
    /** A legal page; names it in the window title. */
    legal?: LegalPage;
    /** A family's page before sign-in; names it in the window title. */
    familyPage?: FamilyPage;
    /** A page outside or below the areas; names it in the window title. */
    page?: NamedPage;
    /** Only with a session; without one the guard leads to a sign-in. */
    requiresSession?: boolean;
    /** Reachable by a family admin held at the gate of the terms of use (Slice 39). */
    openAtTermsGate?: boolean;
  }
}

/**
 * Pages of development builds only. `import.meta.env.DEV` is a constant
 * false in a production build, so the branch — and with it the lazy chunk of
 * the style guide — is dropped from the bundle (checked after `npm run build`).
 */
const devRoutes: RouteRecordRaw[] = import.meta.env.DEV
  ? [
      {
        path: '/styleguide',
        name: 'styleguide',
        component: () => import('../design-system/StyleGuideView.vue'),
      },
    ]
  : [];

/**
 * The dishes area (Slice 11): tabs over the dishes (Slice 12), the
 * ingredient catalogue and the categories.
 */
const dishesRoute: RouteRecordRaw = {
  path: areaPath('dishes').slice(1),
  component: DishesLayout,
  meta: { area: 'dishes', requiresSession: true },
  children: [
    {
      path: '',
      name: 'dishes',
      component: DishesView,
      meta: { area: 'dishes', requiresSession: true },
    },
    {
      path: 'ingredients',
      name: 'ingredients',
      component: IngredientsView,
      meta: { area: 'dishes', dishesTab: 'ingredients', requiresSession: true },
    },
    {
      path: 'categories',
      name: 'categories',
      component: CategoriesView,
      meta: { area: 'dishes', dishesTab: 'categories', requiresSession: true },
    },
  ],
};

/**
 * A dish (Slice 12): a page of its own, without the tabs. The pattern of a
 * dish ID keeps the catalogue's paths apart; the dish's name becomes the
 * window title once it is loaded.
 */
const dishRoute: RouteRecordRaw = {
  path: `${areaPath('dishes').slice(1)}/:id(d[2-9A-HJ-NP-Za-km-z]{11})`,
  name: 'dish',
  component: DishView,
  props: true,
  meta: { area: 'dishes', requiresSession: true },
};

/** The page of each area; the dishes have a route of their own. */
const AREA_VIEWS: Record<Exclude<Area, 'dishes'>, Component> = {
  plan: PlanView,
  shopping: ShoppingView,
  fridge: FridgeView,
  family: FamilyView,
};

const areaRoutes: RouteRecordRaw[] = AREAS.map((area): RouteRecordRaw => {
  if (area === 'dishes') return dishesRoute;
  return {
    path: areaPath(area).slice(1),
    name: area,
    component: AREA_VIEWS[area],
    meta: { area, requiresSession: true },
  };
});

/**
 * Where a visitor without a session signs in (decided 2026-12-18): at the
 * family this device signed in to last, else at the instance's default
 * family (the home lab, plan §1.2), else on the welcome page, which asks for
 * the family's link. `redirect` brings them back to the page they asked for.
 */
async function signInTarget(redirect?: string): Promise<RouteLocationRaw> {
  const slug = lastFamily() ?? (await fetchDefaultFamily())?.slug ?? null;
  if (slug === null) return WELCOME_PATH;
  const query = redirect !== undefined && redirect !== START_PATH ? { redirect } : undefined;
  return { path: familyPath(slug, 'login'), ...(query ? { query } : {}) };
}

/** The first page with a session: the week plan, and without the server the one area that works. */
const homeTarget = (): string => (startedOffline.value ? areaPath('shopping') : START_PATH);

/**
 * `/`: the app with a session, else a sign-in. The way back from a family's
 * provider ends here too (Slice 26): a failure it could not place in a
 * family carries `?oidc_error=`, which goes on to the sign-in page.
 */
async function startTarget(to: RouteLocationNormalized): Promise<RouteLocationRaw> {
  if (await ensureSession()) return homeTarget();
  const target = await signInTarget();
  const error = to.query[OIDC_ERROR_PARAM];
  if (typeof error !== 'string') return target;
  const location = typeof target === 'string' ? { path: target } : target;
  return {
    ...location,
    query: { ...('query' in location ? location.query : {}), [OIDC_ERROR_PARAM]: error },
  };
}

/**
 * A member who is signed in already and opens their own family's login page
 * (a bookmark, the PWA's start) goes straight to the app.
 */
async function skipOwnLogin(to: RouteLocationNormalized): Promise<RouteLocationRaw | true> {
  if (!(await ensureSession())) return true;
  const slug = String(to.params.slug).toLowerCase();
  return session.value?.family?.slug === slug ? homeTarget() : true;
}

/**
 * The family's own link without a page (`/f/<slug>`, the address one types
 * from memory) and any page the family does not have lead to its login page,
 * not to an empty frame (Slice 35). An unknown family is told there.
 */
function toFamilyLogin(to: RouteLocation): RouteLocationRaw {
  return { path: familyPath(String(to.params.slug), 'login'), query: to.query };
}

/**
 * The route table, fixed with the navigation in Slice 4
 * (Notes/sevenbowls-plan.md §2.9). Every area and the profile sit inside the
 * app layout and need a session; the family pages `/f/<slug>/login` and
 * `/f/<slug>/invite` and the welcome page sit outside it, in the sign-in frame.
 * Every other path below `/f/<slug>` leads to the login page.
 */
export const routes: RouteRecordRaw[] = [
  // The empty component is never rendered: the guard always sends the browser on.
  { path: '/', name: 'start', component: { render: () => null }, beforeEnter: startTarget },
  {
    path: '/',
    component: AppLayout,
    children: [
      ...areaRoutes,
      dishRoute,
      {
        path: MEAL_SLOTS_PATH.slice(1),
        name: 'mealSlots',
        component: MealSlotsView,
        meta: { area: 'plan', page: 'mealSlots', requiresSession: true },
      },
      {
        path: SHOPPING_FROM_PLAN_PATH.slice(1),
        name: 'shoppingFromPlan',
        component: ShoppingFromPlanView,
        meta: { area: 'shopping', page: 'shoppingFromPlan', requiresSession: true },
      },
      {
        path: TRASH_PATH.slice(1),
        name: 'trash',
        component: TrashView,
        meta: { area: 'family', page: 'trash', requiresSession: true },
      },
      {
        path: PROFILE_PATH.slice(1),
        name: 'profile',
        component: ProfileView,
        meta: { page: 'profile', requiresSession: true, openAtTermsGate: true },
      },
    ],
  },
  // Reachable without sign-in, outside the app's frame (§2.5.2).
  {
    path: '/',
    component: PublicLayout,
    children: [
      ...(['imprint', 'privacy'] as const).map((page) => ({
        path: LEGAL_PATHS[page].slice(1),
        name: page,
        component: LegalView,
        props: { page },
        meta: { legal: page },
      })),
      // The terms of use (Slice 38), versioned, with PDFs.
      {
        path: TERMS_PATH.slice(1),
        name: 'terms',
        component: TermsView,
        meta: { page: 'terms' as const },
      },
    ],
  },
  // Signing in: one quiet, centred frame (decided 2026-12-18).
  {
    path: '/f/:slug',
    component: AuthLayout,
    children: [
      {
        path: 'login',
        name: 'family-login',
        component: FamilyLoginView,
        props: (route) => ({ slug: String(route.params.slug) }),
        meta: { familyPage: 'login' },
        beforeEnter: skipOwnLogin,
      },
      {
        path: 'invite',
        name: 'family-invite',
        component: FamilyInviteView,
        meta: { familyPage: 'invite' },
      },
      { path: '', redirect: toFamilyLogin },
      { path: ':rest(.*)*', redirect: toFamilyLogin },
    ],
  },
  {
    path: '/',
    component: AuthLayout,
    children: [
      {
        path: WELCOME_PATH.slice(1),
        name: 'welcome',
        component: WelcomeView,
        meta: { page: 'welcome' },
      },
      {
        path: REGISTER_PATH.slice(1),
        name: 'register',
        component: RegisterView,
        meta: { page: 'register' },
      },
      // The answer to new terms of use (Slice 39): quiet, without the app's navigation.
      {
        path: TERMS_DECISION_PATH.slice(1),
        name: 'termsDecision',
        component: TermsDecisionView,
        meta: { page: 'termsDecision', requiresSession: true, openAtTermsGate: true },
      },
    ],
  },
  ...devRoutes,
  { path: '/:pathMatch(.*)*', redirect: START_PATH },
];

/**
 * The session guard: a page that needs a session asks for one (a refresh on
 * the first navigation) and leads to a sign-in without. Returns what removes
 * it, for the tests' own routers.
 */
export function guardSession(target: Router): () => void {
  return target.beforeEach(async (to) => {
    if (!to.meta.requiresSession) return true;
    if (!(await ensureSession())) return signInTarget(to.fullPath);
    return termsGateTarget(to.fullPath, to.meta.openAtTermsGate) ?? true;
  });
}

/**
 * The gate of the terms of use (Slice 39): a family admin whose family has
 * not answered the version in force is led to the page that asks — and back
 * to where they were going once answered. Null when the way is open.
 */
function termsGateTarget(fullPath: string, open = false): RouteLocationRaw | null {
  if (!termsPending.value || open) return null;
  return {
    path: TERMS_DECISION_PATH,
    ...(fullPath !== START_PATH && fullPath !== '/' ? { query: { redirect: fullPath } } : {}),
  };
}

/**
 * New terms that take effect while the app is open (the API answers `403
 * terms_pending`, lib/session.ts learns it) lead to the gate at once, not
 * only at the next navigation. Returns what removes the watch.
 */
export function followTermsGate(target: Router): () => void {
  return watch(termsPending, async (pending) => {
    const current = target.currentRoute.value;
    if (!pending || !current.meta.requiresSession) return;
    const gate = termsGateTarget(current.fullPath, current.meta.openAtTermsGate);
    if (gate !== null) await target.replace(gate);
  });
}

/**
 * A session lost while a page needs it (see `sessionLost`, Slice 9a) leads to
 * the sign-in at once, not only at the next navigation; after signing in
 * again the member is back on that page. Returns what removes the watch, for
 * the tests' own routers.
 */
export function followSessionEnd(target: Router): () => void {
  return watch(sessionLost, async (lost) => {
    const current = target.currentRoute.value;
    if (!lost || !current.meta.requiresSession) return;
    await target.replace(await signInTarget(current.fullPath));
  });
}

export const router = createRouter({
  history: createWebHistory(),
  routes,
});
guardSession(router);
followSessionEnd(router);
followTermsGate(router);

/** The window title names the page, so tabs, history and screen readers can tell them apart. */
export function pageTitle(
  meta: {
    area?: Area;
    dishesTab?: Exclude<DishesTab, 'dishes'>;
    legal?: LegalPage;
    familyPage?: FamilyPage;
    page?: NamedPage;
  },
  subject: string | null = pageSubject.value,
): string {
  const { t } = i18n.global;
  if (subject !== null) return t('app.pageTitle', { page: subject });
  if (meta.page) {
    const page = {
      profile: t('profile.title'),
      welcome: t('welcome.page'),
      register: t('register.page'),
      trash: t('trash.title'),
      mealSlots: t('mealSlots.title'),
      shoppingFromPlan: t('shopping.plan.title'),
      terms: t('terms.title'),
      termsDecision: t('termsDecision.title'),
    }[meta.page];
    return t('app.pageTitle', { page });
  }
  if (meta.familyPage) {
    return t('app.pageTitle', {
      page: meta.familyPage === 'invite' ? t('family.invitePage') : t('family.loginPage'),
    });
  }
  if (meta.legal) {
    return t('app.pageTitle', {
      page: meta.legal === 'imprint' ? t('legal.imprint') : t('legal.privacy'),
    });
  }
  if (meta.dishesTab) return t('app.pageTitle', { page: t(`dishesTabs.${meta.dishesTab}`) });
  return meta.area ? t('app.pageTitle', { page: t(`nav.${meta.area}`) }) : 'Sevenbowls';
}

/**
 * Keeps the window title in step: on every navigation, and when the language
 * changes. Returns what stops it (for the tests' own routers).
 */
export function followPageTitle(target: Router): () => void {
  const removeHook = target.afterEach((to) => {
    document.title = pageTitle(to.meta);
  });
  const stopWatch = watch([i18n.global.locale, pageSubject], () => {
    document.title = pageTitle(target.currentRoute.value.meta);
  });
  return () => {
    removeHook();
    stopWatch();
  };
}
