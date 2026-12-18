<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import { DISHES_TABS, dishesTabPath } from '../../router/paths';

/**
 * The dishes area with its parts (Slice 11): the dishes themselves, the
 * ingredient catalogue and the categories, as tabs above the page. Links, not
 * a tablist: each part is a page with its own address, and the browser's
 * back button moves between them.
 */
const { t } = useI18n();
</script>

<template>
  <div class="sb-dishes">
    <nav class="sb-dishes__tabs" :aria-label="t('dishesTabs.label')">
      <RouterLink
        v-for="tab in DISHES_TABS"
        :key="tab"
        :to="dishesTabPath(tab)"
        class="sb-dishes__tab"
        :data-testid="`tab-${tab}`"
      >
        {{ t(`dishesTabs.${tab}`) }}
      </RouterLink>
    </nav>
    <RouterView />
  </div>
</template>

<style scoped>
.sb-dishes__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin: 0 0 1.5rem;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-dishes__tab {
  display: inline-flex;
  align-items: center;
  min-height: var(--sb-touch-target);
  padding: 0 1rem;
  margin-bottom: -1px;
  color: var(--sb-color-text-muted);
  font-weight: 600;
  text-decoration: none;
  border-bottom: 3px solid transparent;
}

.sb-dishes__tab:hover {
  color: var(--sb-color-text);
}

/* The current part: by weight, colour and the bar under it, not colour alone. */
.sb-dishes__tab[aria-current='page'] {
  color: var(--sb-color-primary-text);
  font-weight: 800;
  border-bottom-color: var(--sb-color-primary);
}
</style>
