<script setup lang="ts">
import { useI18n } from 'vue-i18n';

/**
 * The page for a visitor without a session when the app knows no family
 * (Slice 8, decided 2026-12-18): no family signed in to on this device and no
 * default on the instance. It only asks for the family's link — the app keeps
 * no list of families, and offers no field to try slugs in.
 */
const { t } = useI18n();
</script>

<template>
  <section class="sb-welcome">
    <h1 tabindex="-1">{{ t('welcome.title') }}</h1>
    <p>{{ t('welcome.text') }}</p>
    <p class="sb-welcome__muted">{{ t('welcome.invited') }}</p>
  </section>
</template>

<style scoped>
.sb-welcome {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  text-align: center;
}

h1 {
  margin: 0;
  font-size: 1.5rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-welcome__muted {
  color: var(--sb-color-text-muted);
}
</style>
