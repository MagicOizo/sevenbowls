<script setup lang="ts">
import { INGREDIENT_PICTURES, type CategoryColor, type CategoryIcon } from '@sevenbowls/shared';
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbIngredientPicture from '../../design-system/components/SbIngredientPicture.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { ingredientPictureUrl } from '../../lib/ingredient-pictures';

/**
 * Choosing an ingredient's picture of the set (Slice 44). The current choice
 * shows beside its name; "choose picture" opens the set, a group of radio
 * buttons with a search, so arrow keys move through it and a screen reader
 * names each picture. `undefined` (a new ingredient only) leaves it to the
 * name; `null` is no picture, which shows the category's icon.
 */
const model = defineModel<string | null | undefined>({ required: true });
const props = defineProps<{
  category: { color: CategoryColor; icon: CategoryIcon } | null;
  /** Whether "matching the name" is a choice: only while creating. */
  auto?: boolean;
}>();

const { t, locale } = useI18n();
const id = useId();
const expanded = ref(false);
const query = ref('');

const pictureName = (key: string): string => t(`ingredientPictures.${key}`);

const current = computed(() => {
  if (model.value === undefined) return t('ingredients.pictureAuto');
  if (ingredientPictureUrl(model.value) === null) return t('ingredients.pictureNone');
  return pictureName(model.value as string);
});

const hint = computed(() => {
  if (model.value === undefined) return t('ingredients.pictureAutoHint');
  if (ingredientPictureUrl(model.value) === null) return t('ingredients.pictureNoneHint');
  return null;
});

function folded(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase(locale.value);
}

/** The pictures by their names in the family's language, those that match the search. */
const pictures = computed(() => {
  const needle = folded(query.value.trim());
  return INGREDIENT_PICTURES.map((key) => ({ key, name: pictureName(key) }))
    .filter((picture) => needle === '' || folded(picture.name).includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name, locale.value));
});

/** The radio's value: "" stands for none, "auto" for leaving it to the name. */
const chosen = computed({
  get: () => (model.value === undefined ? 'auto' : (model.value ?? '')),
  set: (value: string) => {
    model.value = value === 'auto' && props.auto ? undefined : value === '' ? null : value;
  },
});
</script>

<template>
  <div class="sb-picture-picker">
    <div class="sb-picture-picker__current">
      <SbIngredientPicture :picture="model" :category="category" size="l" />
      <div class="sb-picture-picker__text">
        <span :id="`${id}-label`" class="sb-picture-picker__label">
          {{ t('ingredients.picture') }}
        </span>
        <span>{{ current }}</span>
      </div>
      <SbButton
        variant="ghost"
        :aria-expanded="expanded"
        :aria-controls="`${id}-set`"
        @click="expanded = !expanded"
      >
        {{ expanded ? t('ingredients.pictureDone') : t('ingredients.pictureChange') }}
      </SbButton>
    </div>
    <p v-if="hint" class="sb-picture-picker__hint">{{ hint }}</p>

    <div v-show="expanded" :id="`${id}-set`" class="sb-picture-picker__set">
      <SbTextField v-model="query" type="search" :label="t('ingredients.pictureSearch')" />
      <div role="radiogroup" :aria-labelledby="`${id}-label`" class="sb-picture-picker__grid">
        <label v-if="auto" class="sb-picture-picker__option sb-picture-picker__option--wide">
          <input v-model="chosen" type="radio" :name="id" value="auto" />
          <span>{{ t('ingredients.pictureAuto') }}</span>
        </label>
        <label class="sb-picture-picker__option sb-picture-picker__option--wide">
          <input v-model="chosen" type="radio" :name="id" value="" />
          <SbIngredientPicture :picture="null" :category="category" size="s" />
          <span>{{ t('ingredients.pictureNone') }}</span>
        </label>
        <label
          v-for="picture in pictures"
          :key="picture.key"
          class="sb-picture-picker__option"
          :title="picture.name"
        >
          <input v-model="chosen" type="radio" :name="id" :value="picture.key" />
          <SbIngredientPicture :picture="picture.key" size="m" />
          <span class="sb-picture-picker__name">{{ picture.name }}</span>
        </label>
      </div>
      <p v-if="pictures.length === 0" class="sb-picture-picker__hint">
        {{ t('ingredients.pictureNoMatch', { query: query.trim() }) }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.sb-picture-picker {
  display: grid;
  gap: 0.5rem;
}

.sb-picture-picker__current {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-picture-picker__text {
  display: grid;
  flex: 1 1 8rem;
  min-width: 0;
}

.sb-picture-picker__label {
  font-weight: 600;
}

.sb-picture-picker__hint {
  margin: 0;
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-picture-picker__set {
  display: grid;
  gap: 0.75rem;
}

.sb-picture-picker__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(4.75rem, 1fr));
  /* Rows as tall as their content: in a scrolling box they would shrink to min-height. */
  grid-auto-rows: max-content;
  align-content: start;
  gap: 0.25rem;
  max-height: 16rem;
  padding: 0.25rem;
  overflow-y: auto;
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-picture-picker__option {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 0.2rem;
  min-height: var(--sb-touch-target);
  padding: 0.4rem 0.2rem;
  font-size: 0.8rem;
  text-align: center;
  border: 2px solid transparent;
  border-radius: var(--sb-radius-s);
  cursor: pointer;
}

.sb-picture-picker__option--wide {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding-inline: 0.6rem;
  font-size: 0.9rem;
  text-align: start;
}

.sb-picture-picker__option:hover {
  background-color: var(--sb-color-primary-soft);
}

/* The radio stays in the page for keyboard and screen reader, out of sight. */
.sb-picture-picker__option input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.sb-picture-picker__option:has(input:checked) {
  background-color: var(--sb-color-primary-soft);
  border-color: var(--sb-color-primary);
}

.sb-picture-picker__option:has(input:focus-visible) {
  outline: 3px solid var(--sb-color-focus-ring);
  outline-offset: 1px;
}

.sb-picture-picker__name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
