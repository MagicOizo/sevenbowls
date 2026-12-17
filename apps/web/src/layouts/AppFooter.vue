<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import LanguageSelect from '../components/LanguageSelect.vue';
import VersionInfo from '../components/VersionInfo.vue';

/** Version and language switch; the style guide link exists in dev builds only. */
const { t } = useI18n();
const isDev = import.meta.env.DEV;
</script>

<template>
  <footer class="sb-footer">
    <LanguageSelect />
    <VersionInfo />
    <RouterLink v-if="isDev" to="/styleguide">{{ t('footer.styleguide') }}</RouterLink>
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
</style>
