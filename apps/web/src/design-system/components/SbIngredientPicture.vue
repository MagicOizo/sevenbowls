<script setup lang="ts">
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import type { CategoryColor, CategoryIcon } from '@sevenbowls/shared';
import { computed } from 'vue';

import { CATEGORY_ICON_DEFINITIONS } from '../../lib/category-icons';
import { ingredientPictureUrl } from '../../lib/ingredient-pictures';

/**
 * An ingredient's picture (Slice 44): its image of the set on a round tile,
 * or without one its category's icon on a tile in the category's colour, as
 * SbCategoryChip draws it. Always beside the ingredient's name, which says
 * what it is: the picture only helps the eye, so it is hidden from screen
 * readers (WCAG 1.1.1, decorative). Without a category (a line whose
 * ingredient is gone) an empty tile keeps the rows aligned.
 */
const props = withDefaults(
  defineProps<{
    picture: string | null | undefined;
    category?: { color: CategoryColor; icon: CategoryIcon } | null;
    size?: 's' | 'm' | 'l';
  }>(),
  { category: null, size: 'm' },
);

const url = computed(() => ingredientPictureUrl(props.picture));
</script>

<template>
  <span
    class="sb-ingredient-picture"
    :class="[`sb-ingredient-picture--${size}`, { 'sb-ingredient-picture--image': url }]"
    :style="
      url === null && category
        ? {
            backgroundColor: `var(--sb-category-${category.color}-bg)`,
            color: `var(--sb-category-${category.color}-fg)`,
          }
        : undefined
    "
    aria-hidden="true"
  >
    <img v-if="url" :src="url" alt="" loading="lazy" decoding="async" />
    <FontAwesomeIcon v-else-if="category" :icon="CATEGORY_ICON_DEFINITIONS[category.icon]" />
  </span>
</template>

<style scoped>
.sb-ingredient-picture {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: 50%;
  background: var(--sb-color-bg);
  box-shadow: inset 0 0 0 1px var(--sb-color-border);
  font-size: 0.95rem;
  overflow: hidden;
}

.sb-ingredient-picture--s {
  width: 1.5rem;
  height: 1.5rem;
  font-size: 0.75rem;
}

.sb-ingredient-picture--l {
  width: 3rem;
  height: 3rem;
  font-size: 1.4rem;
}

.sb-ingredient-picture img {
  width: 78%;
  height: 78%;
  object-fit: contain;
}
</style>
