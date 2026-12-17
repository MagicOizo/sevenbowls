<script setup lang="ts">
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';

/**
 * A short label on a tint (season, frequency, a tag). The meaning is always
 * the text in the slot, never the tint alone (WCAG 1.4.1); the tones only
 * group badges visually.
 */
withDefaults(
  defineProps<{
    tone?: 'primary' | 'secondary' | 'neutral';
    icon?: IconDefinition;
  }>(),
  { tone: 'neutral', icon: undefined },
);
</script>

<template>
  <span class="sb-badge" :class="`sb-badge--${tone}`">
    <FontAwesomeIcon v-if="icon" :icon="icon" aria-hidden="true" />
    <slot />
  </span>
</template>

<style scoped>
.sb-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  padding: 0.15em 0.7em;
  border-radius: var(--sb-radius-pill);
  font-size: 0.875rem;
  font-weight: 700;
}

.sb-badge--primary {
  background-color: var(--sb-color-primary-soft);
  color: var(--sb-color-primary-text);
}

.sb-badge--secondary {
  background-color: var(--sb-color-secondary-soft);
  color: var(--sb-color-secondary-text);
}

.sb-badge--neutral {
  border: 1px solid var(--sb-color-border);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
}
</style>
