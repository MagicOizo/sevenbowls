<script setup lang="ts">
import { LEGAL_PAGES } from '@sevenbowls/shared';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import LanguageSwitch from '../components/LanguageSwitch.vue';
import VersionInfo from '../components/VersionInfo.vue';
import SbLogo from '../design-system/components/SbLogo.vue';
import { legal, legalLinks } from '../lib/legal';
import { LEGAL_PATHS } from '../router/paths';
import { refreshSession, sessionState } from './api';
import AuthFrame from './AuthFrame.vue';
import { adminAppInfo, familyAppUrl, loadAdminLegal } from './instance';
import { ADMIN_AREAS } from './router';
import SignedOutView from './views/SignedOutView.vue';

/**
 * The admin area's frame (Notes/sevenbowls-plan.md §2.5.1): its own bundle with
 * the shared design system, but none of the family app's layout or
 * navigation. Used at a desk, so one simple top bar for every width. Without
 * a session — and on the setup link's page — only the quiet sign-in frame
 * (AuthFrame) shows: no navigation, no version.
 */
const { t, locale } = useI18n();
const route = useRoute();
const main = ref<HTMLElement | null>(null);

// The bar stays in view while scrolling; what sticks or jumps below it (the
// settings navigation, an anchor) needs its height, which grows when the bar
// wraps on a narrow screen.
const bar = ref<HTMLElement | null>(null);
const barHeight = ref(0);
let barObserver: ResizeObserver | null = null;
watch(bar, (el) => {
  barObserver?.disconnect();
  barObserver = null;
  if (el === null || typeof ResizeObserver === 'undefined') return;
  barObserver = new ResizeObserver(() => (barHeight.value = el.offsetHeight));
  barObserver.observe(el);
});
onBeforeUnmount(() => barObserver?.disconnect());

// One refresh at the start: the cookie decides whether there is a session.
onMounted(refreshSession);
onMounted(loadAdminLegal);

/**
 * Imprint and privacy policy (§2.5.2): the frame says which is missing, as
 * long as one is, and links to those that exist — the family app's pages, or
 * where they are kept elsewhere.
 */
const legalMissing = computed(() =>
  legal.value === null
    ? []
    : LEGAL_PAGES.filter((page) => Object.keys(legal.value![page]).length === 0),
);
const pageName = (page: 'imprint' | 'privacy'): string =>
  page === 'imprint' ? t('admin.legal.imprint') : t('admin.legal.privacy');
const links = computed(() =>
  legalLinks(legal.value, locale.value).map(({ page, url }) => ({
    page,
    href: url ?? familyAppUrl(LEGAL_PATHS[page]),
    external: url !== null,
  })),
);

/** A page that needs no session: the setup link's. It shows in the sign-in frame. */
const publicPage = computed(() => {
  const area = route.meta.adminArea;
  return area !== undefined && ADMIN_AREAS[area].public;
});
const signedIn = computed(() => sessionState.value === 'signedIn');

const NAV_AREAS = ['families', 'admins', 'settings', 'terms', 'account'] as const;

/**
 * A link of the bar to the page that is open, without an anchor, is no
 * navigation for the router: it goes back to the top, focus on the heading.
 */
function backToTop(event: MouseEvent, path: string): void {
  if (route.path !== path || route.hash !== '') return;
  event.preventDefault();
  window.scrollTo({ top: 0 });
  main.value?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
}

// As in the family layout: after a navigation, focus goes to the new heading —
// also from an anchor back to the page itself; a jump to an anchor is the
// page's own (SettingsView.vue).
watch(
  () => [route.path, route.hash] as const,
  async ([path, hash], previous) => {
    if (previous === undefined) return;
    if (path === previous[0] && hash !== '') return;
    await nextTick();
    main.value?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  },
);
</script>

<template>
  <AuthFrame v-if="publicPage || !signedIn">
    <RouterView v-if="publicPage" />
    <!-- While the session is checked the card stays empty: nothing flashes. -->
    <p v-else-if="sessionState === 'loading'" class="sb-visually-hidden" role="status">
      {{ t('admin.session.loading') }}
    </p>
    <SignedOutView v-else />
  </AuthFrame>
  <div v-else class="sb-admin" :style="{ '--sb-admin-bar-height': `${barHeight}px` }">
    <a class="sb-admin__skip" href="#main">{{ t('app.skipToContent') }}</a>
    <header ref="bar" class="sb-admin__bar">
      <span class="sb-admin__brand">
        <SbLogo :size="32" wordmark />
        <span class="sb-admin__title">{{ t('admin.title') }}</span>
      </span>
      <nav :aria-label="t('admin.navigation')">
        <ul>
          <li v-for="area in NAV_AREAS" :key="area">
            <RouterLink :to="`/${area}`" @click="backToTop($event, `/${area}`)">
              {{ t(`admin.nav.${area}`) }}
            </RouterLink>
          </li>
        </ul>
      </nav>
    </header>
    <main id="main" ref="main" class="sb-admin__main" tabindex="-1">
      <p v-if="legalMissing.length > 0" class="sb-admin__notice">
        {{ t('admin.legal.missing', { pages: legalMissing.map(pageName).join(', ') }) }}
        <RouterLink to="/settings#legal">{{ t('admin.legal.missingLink') }}</RouterLink>
      </p>
      <RouterView />
    </main>
    <footer class="sb-admin__footer">
      <LanguageSwitch />
      <VersionInfo :source="adminAppInfo" />
      <nav v-if="links.length > 0" class="sb-admin__legal" :aria-label="t('admin.legal.footer')">
        <a
          v-for="link in links"
          :key="link.page"
          :href="link.href"
          :rel="link.external ? 'noopener noreferrer' : undefined"
        >
          {{ pageName(link.page) }}
        </a>
      </nav>
    </footer>
  </div>
</template>

<style scoped>
.sb-admin {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

.sb-admin__skip {
  position: absolute;
  top: 0.5rem;
  left: 0.5rem;
  z-index: 20;
  padding: 0.5rem 1rem;
  color: var(--sb-color-on-primary);
  background-color: var(--sb-color-primary);
  border-radius: var(--sb-radius-s);
  transform: translateY(-200%);
}

.sb-admin__skip:focus {
  transform: none;
}

.sb-admin__bar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 1.5rem;
  padding: 0.75rem 1.5rem;
  background-color: var(--sb-color-surface);
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-admin__brand {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
}

.sb-admin__title {
  font-family: var(--sb-font-heading);
  font-size: 1.1rem;
  color: var(--sb-color-text-muted);
}

ul {
  display: flex;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

nav a {
  display: inline-flex;
  align-items: center;
  min-height: var(--sb-touch-target);
  padding: 0 0.75rem;
  color: var(--sb-color-text);
  text-decoration: none;
  border-radius: var(--sb-radius-s);
}

/* A family's own page lies under "Familien"; the entry stays marked there. */
nav a[aria-current='page'],
nav a.router-link-active {
  font-weight: 700;
  color: var(--sb-color-primary-text);
  background-color: var(--sb-color-primary-soft);
  text-decoration: underline;
  text-underline-offset: 0.3em;
}

.sb-admin__notice {
  margin: 0 0 1.5rem;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-admin__legal {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
}

.sb-admin__legal a,
.sb-admin__notice a {
  color: inherit;
}

.sb-admin__main {
  flex: 1;
  width: 100%;
  max-width: 64rem;
  padding: 2rem 1.5rem;
}

.sb-admin__main:focus {
  outline: none;
}

.sb-admin__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  padding: 1rem 1.5rem;
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
  border-top: 1px solid var(--sb-color-border);
}
</style>
