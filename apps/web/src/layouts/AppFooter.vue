<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';

import LanguageSwitch from '../components/LanguageSwitch.vue';
import VersionInfo from '../components/VersionInfo.vue';
import { legal, legalLinks, loadLegal } from '../lib/legal';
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

const links = computed(() =>
  legalLinks(legal.value, locale.value).map(({ page, url }) => ({
    page,
    label: page === 'imprint' ? t('footer.imprint') : t('footer.privacy'),
    href: url ?? undefined,
    to: url === null ? LEGAL_PATHS[page] : undefined,
  })),
);
</script>

<template>
  <footer class="sb-footer">
    <LanguageSwitch />
    <VersionInfo />
    <RouterLink v-if="isDev" to="/styleguide">{{ t('footer.styleguide') }}</RouterLink>
    <nav v-if="links.length > 0" class="sb-footer__legal" :aria-label="t('footer.legal')">
      <template v-for="link in links" :key="link.page">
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
