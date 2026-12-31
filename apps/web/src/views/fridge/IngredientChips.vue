<script setup lang="ts">
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import type { Category, Ingredient } from '@sevenbowls/shared';
import { useI18n } from 'vue-i18n';

import SbIngredientPicture from '../../design-system/components/SbIngredientPicture.vue';
import { lookOf } from '../../lib/ingredient-pictures';

/**
 * Ingredients as pills (Slice 22), each with its picture (Slice 44); each is
 * a button that takes it out, unless `fixed`.
 */
const props = defineProps<{
  ingredients: Ingredient[];
  categories: Category[];
  label: string;
  fixed?: boolean;
}>();
const emit = defineEmits<{ remove: [ingredient: Ingredient] }>();

const { t } = useI18n();
</script>

<template>
  <ul class="sb-ingredient-chips" :aria-label="label">
    <li v-for="ingredient in ingredients" :key="ingredient.id">
      <span v-if="fixed" class="sb-ingredient-chips__chip">
        <SbIngredientPicture
          v-bind="lookOf(ingredient.id, null, props.ingredients, props.categories)"
          size="s"
        />
        {{ ingredient.name }}
      </span>
      <button
        v-else
        type="button"
        class="sb-ingredient-chips__chip"
        :aria-label="t('fridge.remove', { name: ingredient.name })"
        @click="emit('remove', ingredient)"
      >
        <SbIngredientPicture
          v-bind="lookOf(ingredient.id, null, props.ingredients, props.categories)"
          size="s"
        />
        {{ ingredient.name }}
        <FontAwesomeIcon :icon="faXmark" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>

<style scoped>
.sb-ingredient-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-ingredient-chips__chip {
  display: inline-flex;
  gap: 0.6em;
  align-items: center;
  min-height: var(--sb-touch-target);
  padding: 0 0.9rem 0 0.4rem;
  color: var(--sb-color-text);
  font: inherit;
  font-weight: 700;
  overflow-wrap: anywhere;
  background-color: var(--sb-color-surface);
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-pill);
}

button.sb-ingredient-chips__chip {
  cursor: pointer;
}

button.sb-ingredient-chips__chip:hover {
  background-color: var(--sb-color-primary-soft);
}

span.sb-ingredient-chips__chip {
  border-color: var(--sb-color-border);
}
</style>
