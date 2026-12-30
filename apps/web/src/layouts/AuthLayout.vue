<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';

import LanguageSwitch from '../components/LanguageSwitch.vue';
import SbLogo from '../design-system/components/SbLogo.vue';
import { legal, legalLinks, loadLegal } from '../lib/legal';
import { loadTerms, terms } from '../lib/terms';
import { LEGAL_PATHS, TERMS_PATH } from '../router/paths';

/**
 * The frame of signing in to a family (Slice 8, after the admin area's sign-in
 * frame of 2026-12-18): logo above, a card with the page, below it the
 * language switch and the legal pages (§2.5.2: reachable from the sign-in
 * too). No navigation and no version: nothing behind it is reachable yet.
 */
const { t, locale } = useI18n();

onMounted(() => {
  void loadLegal();
  void loadTerms();
});

const links = computed(() =>
  legalLinks(legal.value, locale.value).map(({ page, url }) => ({
    page,
    label: page === 'imprint' ? t('footer.imprint') : t('footer.privacy'),
    href: url ?? undefined,
    to: url === null ? LEGAL_PATHS[page] : undefined,
  })),
);

/** The terms of use, once a version is published (Slice 38). */
const termsLink = computed(() =>
  terms.value && terms.value.versions.length > 0 ? TERMS_PATH : null,
);
</script>

<template>
  <div class="sb-auth">
    <header class="sb-auth__brand">
      <SbLogo :size="48" wordmark />
    </header>
    <main id="main" class="sb-auth__card" tabindex="-1">
      <RouterView />
    </main>
    <footer class="sb-auth__footer">
      <LanguageSwitch />
      <nav
        v-if="links.length > 0 || termsLink"
        class="sb-auth__legal"
        :aria-label="t('footer.legal')"
      >
        <template v-for="link in links" :key="link.page">
          <RouterLink v-if="link.to" :to="link.to">{{ link.label }}</RouterLink>
          <a v-else :href="link.href" rel="noopener noreferrer">{{ link.label }}</a>
        </template>
        <RouterLink v-if="termsLink" :to="termsLink">{{ t('footer.terms') }}</RouterLink>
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
  justify-content: center;
}

.sb-auth__card {
  width: 100%;
  max-width: 26rem;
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
