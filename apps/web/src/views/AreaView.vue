<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import type { Area } from '../router/paths';

/**
 * The empty page of an area until its package arrives (Notes/sevenbowls-plan.md
 * §3): what the area is for, and with which package it comes. Each area's
 * own view replaces it there.
 */
defineProps<{ area: Area }>();
const { t } = useI18n();
</script>

<template>
  <section class="sb-area">
    <h1 tabindex="-1">{{ t(`nav.${area}`) }}</h1>
    <p>{{ t(`areas.${area}.intro`) }}</p>
    <p class="sb-area__empty">
      {{ t('areas.comingWith', { package: t(`areas.${area}.package`) }) }}
    </p>
  </section>
</template>

<style scoped>
.sb-area {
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

.sb-area__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}
</style>
