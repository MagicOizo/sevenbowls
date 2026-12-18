<script setup lang="ts">
import { LOCALES, type Locale } from '@sevenbowls/shared';
import type { Component } from 'vue';
import { useI18n } from 'vue-i18n';

import { setLocale } from '../lib/locale';
import FlagDe from './flags/FlagDe.vue';
import FlagUs from './flags/FlagUs.vue';

/**
 * The language switch of both front ends (decided 2026-12-18, replacing the
 * select list): a two-part pill, flag and code per language, the current one
 * filled. Buttons with aria-pressed; each is named by the code it shows and
 * its language in itself (`locales.*` reads the same in every catalogue), so
 * whoever cannot read the current language still finds theirs, and voice
 * control finds the button by the code on it. English shows the US flag.
 */
const { t, locale } = useI18n();

const FLAGS: Record<Locale, Component> = { de: FlagDe, en: FlagUs };
</script>

<template>
  <div class="sb-language" role="group" :aria-label="t('footer.language')">
    <button
      v-for="code in LOCALES"
      :key="code"
      type="button"
      class="sb-language__option"
      :lang="code"
      :title="t(`locales.${code}`)"
      :aria-pressed="locale === code"
      @click="setLocale(code)"
    >
      <component :is="FLAGS[code]" class="sb-language__flag" />
      <span>{{ code }}</span>
      <span class="sb-visually-hidden">{{ t(`locales.${code}`) }}</span>
    </button>
  </div>
</template>

<style scoped>
.sb-language {
  display: inline-flex;
  padding: 2px;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: 999px;
}

.sb-language__option {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-height: calc(var(--sb-touch-target) - 6px);
  padding: 0 0.8rem;
  font: inherit;
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
  background: none;
  border: 0;
  border-radius: 999px;
  cursor: pointer;
}

.sb-language__option:hover {
  color: var(--sb-color-text);
}

.sb-language__option[aria-pressed='true'] {
  font-weight: 700;
  color: var(--sb-color-primary-text);
  background-color: var(--sb-color-primary-soft);
}

.sb-language__flag {
  flex: none;
  border-radius: 2.5px;
  box-shadow: 0 0 0 1px rgb(0 0 0 / 12%);
}
</style>
