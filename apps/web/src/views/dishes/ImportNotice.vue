<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import type { ImportField, ImportReport } from '../../lib/recipe-import';

/**
 * Says what an import brought (Slice 14): what was taken, what the page does
 * not say, what stayed as it was — and, for a page without structured data,
 * why there is so little and what to do about it.
 */
const props = defineProps<{ report: ImportReport }>();
const { t, locale } = useI18n();

/** Literal keys, so the catalogue check sees each one. */
const names = computed<Record<ImportField, string>>(() => ({
  name: t('dish.import.fields.name'),
  image: t('dish.import.fields.image'),
  description: t('dish.import.fields.description'),
  prepMinutes: t('dish.import.fields.prepMinutes'),
  servings: t('dish.import.fields.servings'),
  ingredients: t('dish.import.fields.ingredients'),
  instructions: t('dish.import.fields.instructions'),
}));

const listOf = (fields: readonly ImportField[]): string =>
  new Intl.ListFormat(locale.value, { style: 'long', type: 'conjunction' }).format(
    fields.map((field) => names.value[field]),
  );

const sentences = computed(() => {
  const { structured, taken, kept, missing, imageFailed, linesDeclined } = props.report;
  return [
    structured ? null : t('dish.import.unstructured'),
    taken.length > 0
      ? t('dish.import.taken', { fields: listOf(taken) })
      : t('dish.import.nothingTaken'),
    imageFailed ? t('dish.import.imageFailed') : null,
    linesDeclined ? t('dish.import.linesDeclined') : null,
    kept.length > 0 ? t('dish.import.kept', { fields: listOf(kept) }) : null,
    structured && missing.length > 0 ? t('dish.import.missing', { fields: listOf(missing) }) : null,
    structured ? null : t('dish.import.byHand'),
  ].filter((sentence): sentence is string => sentence !== null);
});
</script>

<template>
  <div class="sb-import-notice">
    <p v-for="sentence in sentences" :key="sentence">{{ sentence }}</p>
  </div>
</template>

<style scoped>
.sb-import-notice {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

p {
  margin: 0;
}
</style>
