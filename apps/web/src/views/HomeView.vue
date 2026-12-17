<script setup lang="ts">
import { onMounted, ref } from 'vue';

import SbLogo from '../design-system/components/SbLogo.vue';
import { fetchAppInfo, type AppInfo } from '../lib/app-info';

/*
 * Placeholder start page: it proves that the SPA, the shared package and the
 * API reach each other, now in the design of Slice 1. The SPA shell and the
 * UI text catalogues (Slice 4) replace it.
 */
const info = ref<AppInfo | null>(null);
const isDev = import.meta.env.DEV;

onMounted(async () => {
  info.value = await fetchAppInfo();
});
</script>

<template>
  <main class="home">
    <h1><SbLogo :size="72" wordmark /></h1>
    <p v-if="info" data-testid="version">Version {{ info.version }} ({{ info.environment }})</p>
    <p v-else data-testid="version">Version unbekannt – API nicht erreichbar</p>
    <RouterLink v-if="isDev" to="/styleguide">Style-Guide</RouterLink>
  </main>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  max-width: 40rem;
  margin: 0 auto;
  padding: 5rem 1rem;
  text-align: center;
}

.home h1 {
  margin: 0;
}

.home p {
  margin: 0;
  color: var(--sb-color-text-muted);
}
</style>
