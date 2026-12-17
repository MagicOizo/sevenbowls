<script setup lang="ts">
import { useI18n } from 'vue-i18n';

/** What the admin area shows without a session — until Slice 7 brings the sign-in. */
const { t } = useI18n();
</script>

<template>
  <section class="sb-signed-out">
    <h1 tabindex="-1">{{ t('admin.session.signedOutTitle') }}</h1>
    <p>{{ t('admin.session.signedOut') }}</p>
    <p class="sb-signed-out__how">{{ t('admin.session.signedOutHow') }}</p>
  </section>
</template>

<style scoped>
.sb-signed-out {
  max-width: 40rem;
}

h1 {
  margin: 0 0 1rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0 0 0.75rem;
}

.sb-signed-out__how {
  color: var(--sb-color-text-muted);
}
</style>
