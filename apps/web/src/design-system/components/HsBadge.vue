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
  <span class="hs-badge" :class="`hs-badge--${tone}`">
    <FontAwesomeIcon v-if="icon" :icon="icon" aria-hidden="true" />
    <slot />
  </span>
</template>

<style scoped>
.hs-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  padding: 0.15em 0.7em;
  border-radius: var(--hs-radius-pill);
  font-size: 0.875rem;
  font-weight: 700;
}

.hs-badge--primary {
  background-color: var(--hs-color-primary-soft);
  color: var(--hs-color-primary-text);
}

.hs-badge--secondary {
  background-color: var(--hs-color-secondary-soft);
  color: var(--hs-color-secondary-text);
}

.hs-badge--neutral {
  border: 1px solid var(--hs-color-border);
  background-color: var(--hs-color-surface);
  color: var(--hs-color-text);
}
</style>
