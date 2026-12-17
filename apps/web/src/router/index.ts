import { watch } from 'vue';
import { createRouter, createWebHistory, type Router, type RouteRecordRaw } from 'vue-router';

import type { LegalPage } from '@sevenbowls/shared';

import AppLayout from '../layouts/AppLayout.vue';
import PublicLayout from '../layouts/PublicLayout.vue';
import { i18n } from '../lib/i18n';
import { fetchDefaultFamily } from '../lib/families';
import AreaView from '../views/AreaView.vue';
import FamilyLoginView from '../views/FamilyLoginView.vue';
import LegalView from '../views/LegalView.vue';
import {
  areaPath,
  AREAS,
  FAMILY_PAGES,
  familyPath,
  LEGAL_PATHS,
  START_PATH,
  type Area,
  type FamilyPage,
} from './paths';

declare module 'vue-router' {
  interface RouteMeta {
    /** The area a page belongs to; names it in the window title. */
    area?: Area;
    /** A legal page; names it in the window title. */
    legal?: LegalPage;
    /** A family's page before sign-in; names it in the window title. */
    familyPage?: FamilyPage;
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

/** Until each area's package arrives, its page is the empty AreaView. */
const areaRoutes: RouteRecordRaw[] = AREAS.map((area) => ({
  path: areaPath(area).slice(1),
  name: area,
  component: AreaView,
  props: { area },
  meta: { area },
}));

/**
 * Where `/` leads: the sign-in of the default family when the instance has
 * one (the home lab, plan §1.2), else the week plan. From Slice 8 a session
 * goes first.
 */
async function startTarget(): Promise<string> {
  const family = await fetchDefaultFamily();
  return family ? familyPath(family.slug, 'login') : START_PATH;
}

/**
 * The route table, fixed with the navigation in Slice 4
 * (Notes/sevenbowls-plan.md §2.9). Every area sits inside the app layout; the
 * family pages `/f/<slug>/login` and `/f/<slug>/invite` sit outside it.
 */
export const routes: RouteRecordRaw[] = [
  // The empty component is never rendered: the guard always sends the browser on.
  { path: '/', name: 'start', component: { render: () => null }, beforeEnter: startTarget },
  { path: '/', component: AppLayout, children: areaRoutes },
  // Reachable without sign-in, outside the app's frame (§2.5.2).
  {
    path: '/',
    component: PublicLayout,
    children: (['imprint', 'privacy'] as const).map((page) => ({
      path: LEGAL_PATHS[page].slice(1),
      name: page,
      component: LegalView,
      props: { page },
      meta: { legal: page },
    })),
  },
  {
    path: '/f/:slug',
    component: PublicLayout,
    children: FAMILY_PAGES.map((page) => ({
      path: page,
      name: `family-${page}`,
      component: FamilyLoginView,
      props: (route) => ({ slug: String(route.params.slug), page }),
      meta: { familyPage: page },
    })),
  },
  ...devRoutes,
  { path: '/:pathMatch(.*)*', redirect: START_PATH },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

/** The window title names the page, so tabs, history and screen readers can tell them apart. */
export function pageTitle(meta: {
  area?: Area;
  legal?: LegalPage;
  familyPage?: FamilyPage;
}): string {
  const { t } = i18n.global;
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
  const stopWatch = watch(i18n.global.locale, () => {
    document.title = pageTitle(target.currentRoute.value.meta);
  });
  return () => {
    removeHook();
    stopWatch();
  };
}
