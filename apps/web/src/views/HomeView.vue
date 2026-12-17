<script setup lang="ts">
import { PRODUCT_NAME } from '@hestia/shared';
import { onMounted, ref } from 'vue';

import { fetchAppInfo, type AppInfo } from '../lib/app-info';

/*
 * Placeholder start page for the project skeleton (Slice 0): it proves that
 * the SPA, the shared package and the API reach each other. Design (Slice 1)
 * and the UI text catalogues (Slice 4) replace it.
 */
const info = ref<AppInfo | null>(null);

onMounted(async () => {
  info.value = await fetchAppInfo();
});
</script>

<template>
  <main class="home">
    <h1>{{ PRODUCT_NAME }}</h1>
    <p v-if="info" data-testid="version">Version {{ info.version }} ({{ info.environment }})</p>
    <p v-else data-testid="version">Version unbekannt – API nicht erreichbar</p>
  </main>
</template>

<style scoped>
.home {
  font-family: system-ui, sans-serif;
  max-width: 40rem;
  margin: 4rem auto;
  padding: 0 1rem;
}
</style>
