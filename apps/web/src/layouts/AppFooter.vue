<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';

import LanguageSwitch from '../components/LanguageSwitch.vue';
import VersionInfo from '../components/VersionInfo.vue';
import { legal, legalLinks, loadLegal } from '../lib/legal';
import { loadTerms, terms } from '../lib/terms';
import { LEGAL_PATHS, TERMS_PATH } from '../router/paths';

/**
 * Version, language switch, and the links to imprint, privacy policy and
 * terms of use on every page (§2.5.2, Slice 38) — each only when the instance
 * has it. A page kept as a
 * link elsewhere is linked there directly. The style guide link exists in
 * dev builds only.
 */
const { t, locale } = useI18n();
const isDev = import.meta.env.DEV;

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
  <footer class="sb-footer">
    <LanguageSwitch />
    <VersionInfo />
    <RouterLink v-if="isDev" to="/styleguide">{{ t('footer.styleguide') }}</RouterLink>
    <nav
      v-if="links.length > 0 || termsLink"
      class="sb-footer__legal"
      :aria-label="t('footer.legal')"
    >
      <template v-for="link in links" :key="link.page">
        <a v-if="link.href" :href="link.href" rel="noopener noreferrer">{{ link.label }}</a>
        <RouterLink v-else :to="link.to!">{{ link.label }}</RouterLink>
      </template>
      <RouterLink v-if="termsLink" :to="termsLink">{{ t('footer.terms') }}</RouterLink>
    </nav>
  </footer>
</template>

<style scoped>
.sb-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-footer__legal {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
}

.sb-footer a {
  color: inherit;
}
</style>
