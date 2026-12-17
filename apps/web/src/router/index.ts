import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

import HomeView from '../views/HomeView.vue';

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
 * The route table. The navigation itself is fixed in Slice 4
 * (Notes/sevenbowls-plan.md §2.9); until then there is only the start page.
 */
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    ...devRoutes,
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
