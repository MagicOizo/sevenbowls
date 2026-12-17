<script setup lang="ts">
import { isLocale, LOCALES } from '@sevenbowls/shared';
import { useI18n } from 'vue-i18n';

import { setLocale } from '../lib/locale';

/**
 * The language switch in the footer of both front ends (decided 2026-12-17).
 * A native <select>: keyboard, screen readers and phones handle it without
 * help. Every language is named in itself (`locales.*` reads the same in each
 * catalogue), so whoever cannot read the current one still finds theirs.
 */
const { t, locale } = useI18n();
const id = 'sb-language-select';

function onChange(event: Event): void {
  // The DOM types an event's target only as EventTarget; this handler sits on the <select>.
  const { value } = event.target as HTMLSelectElement;
  if (isLocale(value)) setLocale(value);
}
</script>

<template>
  <span class="sb-language">
    <label :for="id">{{ t('footer.language') }}</label>
    <select :id="id" :value="locale" @change="onChange">
      <option v-for="code in LOCALES" :key="code" :value="code" :lang="code">
        {{ t(`locales.${code}`) }}
      </option>
    </select>
  </span>
</template>

<style scoped>
.sb-language {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

select {
  min-height: var(--sb-touch-target);
  padding: 0 0.5rem;
  font: inherit;
  color: var(--sb-color-text);
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-s);
}
</style>
