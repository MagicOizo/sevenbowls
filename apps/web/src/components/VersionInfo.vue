<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import { fetchAppInfo, type AppInfo } from '../lib/app-info';

/**
 * The running version as the API reports it, for the footer of both front
 * ends. The admin app passes its own `source`: on a host of its own (ADMIN_URL)
 * there is no /api/v1/version.
 */
const props = withDefaults(defineProps<{ source?: () => Promise<AppInfo | null> }>(), {
  source: fetchAppInfo,
});
const { t } = useI18n();
const info = ref<AppInfo | null>(null);
const loaded = ref(false);

async function load(): Promise<void> {
  info.value ??= await props.source();
  loaded.value = true;
}

/** The app starts without a network too (Slice 21): an unknown version is asked for again. */
function retry(): void {
  if (loaded.value && info.value === null && document.visibilityState === 'visible') void load();
}

onMounted(() => {
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', retry);
  void load();
});
onBeforeUnmount(() => {
  window.removeEventListener('online', retry);
  document.removeEventListener('visibilitychange', retry);
});
</script>

<template>
  <span data-testid="version">
    <template v-if="info">{{ t('footer.version', { version: info.version }) }}</template>
    <template v-else-if="loaded">{{ t('footer.versionUnknown') }}</template>
  </span>
</template>
