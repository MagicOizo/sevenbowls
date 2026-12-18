<script setup lang="ts">
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import type { CategoryColor, CategoryIcon } from '@sevenbowls/shared';

import { CATEGORY_ICON_DEFINITIONS } from '../../lib/category-icons';

/**
 * A category (Slice 11): its icon on a tile in its colour, and its name
 * beside it. The name is what it means; tile and icon only help the eye
 * find it (WCAG 1.4.1), so both are hidden from screen readers. Without a
 * label the chip is the bare tile, for a place that names the category
 * already (a heading, a picker's preview).
 */
withDefaults(
  defineProps<{
    color: CategoryColor;
    icon: CategoryIcon;
    label?: string;
    size?: 'm' | 'l';
  }>(),
  { label: undefined, size: 'm' },
);
</script>

<template>
  <span class="sb-category" :class="`sb-category--${size}`">
    <span
      class="sb-category__tile"
      :style="{
        backgroundColor: `var(--sb-category-${color}-bg)`,
        color: `var(--sb-category-${color}-fg)`,
      }"
      aria-hidden="true"
    >
      <FontAwesomeIcon :icon="CATEGORY_ICON_DEFINITIONS[icon]" />
    </span>
    <span v-if="label" class="sb-category__label">{{ label }}</span>
  </span>
</template>

<style scoped>
.sb-category {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
}

.sb-category__tile {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--sb-radius-s);
  font-size: 1rem;
}

.sb-category--l .sb-category__tile {
  width: 2.75rem;
  height: 2.75rem;
  font-size: 1.35rem;
}

.sb-category__label {
  overflow-wrap: anywhere;
}
</style>
