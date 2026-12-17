<script setup lang="ts">
import { LEGAL_PAGES, type LegalPage, isLocale, pickLegal } from '@sevenbowls/shared';
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';

import LanguageSelect from '../components/LanguageSelect.vue';
import VersionInfo from '../components/VersionInfo.vue';
import { legal, loadLegal } from '../lib/legal';
import { LEGAL_PATHS } from '../router/paths';

/**
 * Version, language switch, and the links to imprint and privacy policy on
 * every page (§2.5.2) — each only when the instance has it. A page kept as a
 * link elsewhere is linked there directly. The style guide link exists in
 * dev builds only.
 */
const { t, locale } = useI18n();
const isDev = import.meta.env.DEV;

onMounted(loadLegal);

const legalLinks = computed(() => {
  const answer = legal.value;
  if (answer === null) return [];
  const language = isLocale(locale.value) ? locale.value : 'de';
  return LEGAL_PAGES.flatMap((page: LegalPage) => {
    const content = pickLegal(answer[page], language);
    if (content === null) return [];
    const label = page === 'imprint' ? t('footer.imprint') : t('footer.privacy');
    return [
      content.kind === 'url'
        ? { page, label, href: content.url, to: undefined }
        : { page, label, href: undefined, to: LEGAL_PATHS[page] },
    ];
  });
});
</script>

<template>
  <footer class="sb-footer">
    <LanguageSelect />
    <VersionInfo />
    <RouterLink v-if="isDev" to="/styleguide">{{ t('footer.styleguide') }}</RouterLink>
    <nav v-if="legalLinks.length > 0" class="sb-footer__legal" :aria-label="t('footer.legal')">
      <template v-for="link in legalLinks" :key="link.page">
        <a v-if="link.href" :href="link.href" rel="noopener noreferrer">{{ link.label }}</a>
        <RouterLink v-else :to="link.to!">{{ link.label }}</RouterLink>
      </template>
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
