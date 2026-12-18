<script setup lang="ts">
import { LEGAL_PAGES } from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import LanguageSelect from '../components/LanguageSelect.vue';
import VersionInfo from '../components/VersionInfo.vue';
import SbLogo from '../design-system/components/SbLogo.vue';
import { legal, loadLegal } from '../lib/legal';
import { LEGAL_PATHS } from '../router/paths';
import { refreshSession, sessionState } from './api';
import { ADMIN_AREAS } from './router';
import SignedOutView from './views/SignedOutView.vue';

/**
 * The admin area's frame (Notes/sevenbowls-plan.md §2.5.1): its own bundle with
 * the shared design system, but none of the family app's layout or
 * navigation. Used at a desk, so one simple top bar for every width.
 */
const { t } = useI18n();
const route = useRoute();
const main = ref<HTMLElement | null>(null);

// One refresh at the start: the cookie decides whether there is a session.
onMounted(refreshSession);
onMounted(loadLegal);

/**
 * Imprint and privacy policy (§2.5.2): the frame says which is missing, as
 * long as one is, and links to those that exist — the family app's pages.
 */
const legalMissing = computed(() =>
  legal.value === null
    ? []
    : LEGAL_PAGES.filter((page) => Object.keys(legal.value![page]).length === 0),
);
const legalPresent = computed(() =>
  legal.value === null ? [] : LEGAL_PAGES.filter((page) => !legalMissing.value.includes(page)),
);
const pageName = (page: 'imprint' | 'privacy'): string =>
  page === 'imprint' ? t('admin.legal.imprint') : t('admin.legal.privacy');

/** A page that needs no session (the setup link), or a session to show the page; else the sign-in. */
const showPage = computed(() => {
  const area = route.meta.adminArea;
  return (area !== undefined && ADMIN_AREAS[area].public) || sessionState.value === 'signedIn';
});

// As in the family layout: after a navigation, focus goes to the new heading.
watch(
  () => route.path,
  async (_path, previous) => {
    if (previous === undefined) return;
    await nextTick();
    main.value?.querySelector<HTMLElement>('h1')?.focus();
  },
);
</script>

<template>
  <div class="sb-admin">
    <a class="sb-admin__skip" href="#main">{{ t('app.skipToContent') }}</a>
    <header class="sb-admin__bar">
      <span class="sb-admin__brand">
        <SbLogo :size="32" wordmark />
        <span class="sb-admin__title">{{ t('admin.title') }}</span>
      </span>
      <nav :aria-label="t('admin.navigation')">
        <ul>
          <li>
            <RouterLink to="/families">{{ t('admin.nav.families') }}</RouterLink>
          </li>
          <li>
            <RouterLink to="/admins">{{ t('admin.nav.admins') }}</RouterLink>
          </li>
          <li>
            <RouterLink to="/settings">{{ t('admin.nav.settings') }}</RouterLink>
          </li>
          <li v-if="sessionState === 'signedIn'">
            <RouterLink to="/account">{{ t('admin.nav.account') }}</RouterLink>
          </li>
        </ul>
      </nav>
    </header>
    <main id="main" ref="main" class="sb-admin__main" tabindex="-1">
      <p v-if="sessionState === 'signedIn' && legalMissing.length > 0" class="sb-admin__notice">
        {{ t('admin.legal.missing', { pages: legalMissing.map(pageName).join(', ') }) }}
        <RouterLink to="/settings#legal">{{ t('admin.legal.missingLink') }}</RouterLink>
      </p>
      <RouterView v-if="showPage" />
      <p v-else-if="sessionState === 'loading'" role="status">{{ t('admin.session.loading') }}</p>
      <SignedOutView v-else />
    </main>
    <footer class="sb-admin__footer">
      <LanguageSelect />
      <VersionInfo />
      <nav
        v-if="legalPresent.length > 0"
        class="sb-admin__legal"
        :aria-label="t('admin.legal.footer')"
      >
        <a v-for="page in legalPresent" :key="page" :href="LEGAL_PATHS[page]">
          {{ pageName(page) }}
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
