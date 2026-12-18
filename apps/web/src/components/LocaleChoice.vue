<script setup lang="ts">
import { LOCALES, type Locale } from '@sevenbowls/shared';
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';

/**
 * One language out of the app's, as a radio group with its legend — the
 * family's language (Slice 11a) and an invitation's. Each name is written in
 * its own language (`lang`), so a screen reader speaks it right.
 */
const model = defineModel<Locale>({ required: true });
defineProps<{ legend: string; hint?: string; disabled?: boolean }>();
const { t } = useI18n();
const group = useId();
</script>

<template>
  <fieldset class="sb-locale-choice" :disabled="disabled">
    <legend>{{ legend }}</legend>
    <p v-if="hint" class="sb-locale-choice__hint">{{ hint }}</p>
    <label v-for="code in LOCALES" :key="code" class="sb-locale-choice__radio">
      <input
        type="radio"
        :name="group"
        :value="code"
        :checked="model === code"
        @change="model = code"
      />
      <span :lang="code">{{ t(`locales.${code}`) }}</span>
    </label>
  </fieldset>
</template>

<style scoped>
.sb-locale-choice {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.5rem;
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  width: 100%;
  margin-bottom: 0.5rem;
  padding: 0;
  font-weight: 700;
}

.sb-locale-choice__hint {
  width: 100%;
  margin: 0 0 0.25rem;
  color: var(--sb-color-text-muted);
}

.sb-locale-choice__radio {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-height: var(--sb-touch-target);
}

.sb-locale-choice__radio input {
  width: 1.25rem;
  height: 1.25rem;
  accent-color: var(--sb-color-primary);
}
</style>
