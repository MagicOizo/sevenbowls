<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { fetchAppInfo, type AppInfo } from '../lib/app-info';

/** The running version as the API reports it, for the footer of both front ends. */
const { t } = useI18n();
const info = ref<AppInfo | null>(null);
const loaded = ref(false);

onMounted(async () => {
  info.value = await fetchAppInfo();
  loaded.value = true;
});
</script>

<template>
  <span data-testid="version">
    <template v-if="info">{{ t('footer.version', { version: info.version }) }}</template>
    <template v-else-if="loaded">{{ t('footer.versionUnknown') }}</template>
  </span>
</template>
