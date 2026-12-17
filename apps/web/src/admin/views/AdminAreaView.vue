<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import { ADMIN_AREAS, adminPageName, type AdminArea } from '../router';

/** The empty page of an admin area until its slice arrives. */
defineProps<{ area: AdminArea }>();
const { t } = useI18n();
</script>

<template>
  <section class="sb-admin-area">
    <h1 tabindex="-1">{{ adminPageName(area) }}</h1>
    <p>{{ t(`admin.areas.${area}`) }}</p>
    <p v-if="ADMIN_AREAS[area].slice !== null" class="sb-admin-area__empty">
      {{ t('admin.areas.comingWith', { slice: ADMIN_AREAS[area].slice }) }}
    </p>
  </section>
</template>

<style scoped>
.sb-admin-area {
  max-width: 40rem;
}

h1 {
  margin: 0 0 1rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0 0 0.75rem;
}

.sb-admin-area__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}
</style>
