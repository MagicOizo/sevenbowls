<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import LanguageSwitch from '../components/LanguageSwitch.vue';
import SbLogo from '../design-system/components/SbLogo.vue';
import { legal, legalLinks } from '../lib/legal';
import { LEGAL_PATHS } from '../router/paths';
import { familyAppUrl } from './instance';

/**
 * The admin area before sign-in (decided 2026-12-18): one quiet, centred
 * page — logo and "Server-Verwaltung" above, a card with the content, below it
 * the language switch and the legal pages, once the instance has them. No
 * navigation and no version: nothing of the area shows without a session.
 */
const { t, locale } = useI18n();

// The legal pages are the family app's (another SPA, maybe on another
// host with ADMIN_URL): plain, absolute links.
const links = computed(() =>
  legalLinks(legal.value, locale.value).map(({ page, url }) => ({
    page,
    label: page === 'imprint' ? t('admin.legal.imprint') : t('admin.legal.privacy'),
    href: url ?? familyAppUrl(LEGAL_PATHS[page]),
    external: url !== null,
  })),
);
</script>

<template>
  <div class="sb-auth">
    <header class="sb-auth__brand">
      <SbLogo :size="48" wordmark />
      <span class="sb-auth__title">{{ t('admin.title') }}</span>
    </header>
    <main id="main" class="sb-auth__card" tabindex="-1">
      <slot />
    </main>
    <footer class="sb-auth__footer">
      <LanguageSwitch />
      <nav v-if="links.length > 0" class="sb-auth__legal" :aria-label="t('admin.legal.footer')">
        <a
          v-for="link in links"
          :key="link.page"
          :href="link.href"
          :rel="link.external ? 'noopener noreferrer' : undefined"
        >
          {{ link.label }}
        </a>
      </nav>
    </footer>
  </div>
</template>

<style scoped>
.sb-auth {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1.5rem;
  min-height: 100vh;
  padding: 2rem 1rem;
}

.sb-auth__brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
}

.sb-auth__title {
  font-family: var(--sb-font-heading);
  font-size: 1.1rem;
  color: var(--sb-color-text-muted);
}

.sb-auth__card {
  width: 100%;
  max-width: 24rem;
  padding: 2rem 1.75rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
  box-shadow: var(--sb-shadow-card);
}

.sb-auth__card:focus {
  outline: none;
}

.sb-auth__footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-auth__legal {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem 1rem;
}

.sb-auth__legal a {
  color: inherit;
}
</style>
