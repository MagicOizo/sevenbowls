import { createRouter, createWebHistory } from 'vue-router';

import HomeView from '../views/HomeView.vue';

/**
 * The route table. The navigation itself is fixed in Slice 4
 * (Notes/hestia-plan.md §2.9); until then there is only the start page.
 */
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
