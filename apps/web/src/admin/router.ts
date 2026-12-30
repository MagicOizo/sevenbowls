import { watch } from 'vue';
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

import { i18n } from '../lib/i18n';
import AccountView from './views/AccountView.vue';
import AdminsView from './views/AdminsView.vue';
import FamiliesView from './views/FamiliesView.vue';
import FamilyView from './views/FamilyView.vue';
import SettingsView from './views/SettingsView.vue';
import SetupView from './views/SetupView.vue';
import TermsAdminView from './views/TermsAdminView.vue';

/**
 * The pages of the admin area; `public` pages work without a session (the
 * setup link, which is how a session begins).
 */
export const ADMIN_AREAS = {
  families: { public: false },
  admins: { public: false },
  settings: { public: false },
  terms: { public: false },
  account: { public: false },
  setup: { public: true },
} as const;

export type AdminArea = keyof typeof ADMIN_AREAS;

declare module 'vue-router' {
  interface RouteMeta {
    adminArea?: AdminArea;
  }
}

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/families' },
  {
    path: '/families',
    name: 'families',
    component: FamiliesView,
    meta: { adminArea: 'families' },
  },
  {
    path: '/families/:id',
    name: 'family',
    component: FamilyView,
    props: true,
    meta: { adminArea: 'families' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: SettingsView,
    meta: { adminArea: 'settings' },
  },
  {
    path: '/terms',
    name: 'terms',
    component: TermsAdminView,
    meta: { adminArea: 'terms' },
  },
  {
    path: '/admins',
    name: 'admins',
    component: AdminsView,
    meta: { adminArea: 'admins' },
  },
  {
    path: '/account',
    name: 'account',
    component: AccountView,
    meta: { adminArea: 'account' },
  },
  // Where setup, recovery and invitation links lead (apps/api/src/admins/setup-links.ts, SETUP_PATH).
  {
    path: '/setup',
    name: 'setup',
    component: SetupView,
    meta: { adminArea: 'setup' },
  },
  { path: '/:pathMatch(.*)*', redirect: '/families' },
];

/**
 * The admin area's own router (Notes/sevenbowls-plan.md §2.5.1): everything
 * lives under `/admin/`, nothing of the family app's routes or navigation.
 */
export const adminRouter = createRouter({
  history: createWebHistory('/admin/'),
  routes,
  // Back and forward return to where the page was; an anchor such as
  // `/settings#legal` (Slice 29) goes below the bar that stays in view
  // (AdminApp.vue) — without its element, the settings have not loaded yet and
  // the page scrolls there itself; everything else starts at the top.
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash !== '' && document.getElementById(decodeURIComponent(to.hash.slice(1)))) {
      const bar = document.querySelector<HTMLElement>('.sb-admin__bar');
      return { el: to.hash, top: (bar?.offsetHeight ?? 0) + 16 };
    }
    return to.hash === '' ? { top: 0 } : false;
  },
});

/** The heading of an admin page. */
export function adminPageName(area: AdminArea): string {
  const { t } = i18n.global;
  return area === 'setup' ? t('admin.setup.title') : t(`admin.nav.${area}`);
}

/** The window title of an admin page. */
function adminTitle(area: AdminArea | undefined): string {
  return area
    ? i18n.global.t('admin.pageTitle', { page: adminPageName(area) })
    : i18n.global.t('admin.title');
}

// On every navigation, and when the language changes under the same page.
adminRouter.afterEach((to) => {
  document.title = adminTitle(to.meta.adminArea);
});
watch(i18n.global.locale, () => {
  document.title = adminTitle(adminRouter.currentRoute.value.meta.adminArea);
});
