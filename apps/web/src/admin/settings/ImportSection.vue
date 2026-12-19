<script setup lang="ts">
import type { SettingsSnapshot } from '@sevenbowls/shared';
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { adminApi } from '../api';
import { errorText } from './error-text';

/**
 * The recipe import on the settings page (Notes/sevenbowls-plan.md §2.6,
 * Slice 14): whether the server may open addresses in private networks for
 * it. Off by default; the warning says what switching it on means.
 */
const props = defineProps<{ snapshot: SettingsSnapshot }>();
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t } = useI18n();

const stored = (): boolean => props.snapshot.values['import.privateNetworks'] === true;
const allowed = ref(stored());
const formError = ref<string | null>(null);
const savedNotice = ref(false);
const saving = ref(false);

watch(
  () => props.snapshot,
  () => (allowed.value = stored()),
);

async function save(): Promise<void> {
  formError.value = null;
  savedNotice.value = false;
  saving.value = true;
  try {
    const snapshot = await adminApi<SettingsSnapshot>('/settings', {
      method: 'PATCH',
      body: { values: { 'import.privateNetworks': allowed.value } },
    });
    emit('saved', snapshot);
    savedNotice.value = true;
  } catch (error) {
    formError.value = errorText(t, error);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="sb-import-settings" aria-labelledby="import-title">
    <h2 id="import-title">{{ t('admin.settings.import.title') }}</h2>
    <p class="sb-import-settings__intro">{{ t('admin.settings.import.intro') }}</p>
    <form class="sb-import-settings__form" novalidate @submit.prevent="save">
      <SbToggle v-model="allowed" :label="t('admin.settings.import.privateNetworks')" />
      <p class="sb-import-settings__intro">{{ t('admin.settings.import.warning') }}</p>
      <div class="sb-import-settings__actions">
        <SbButton type="submit" :disabled="saving">
          {{ saving ? t('admin.settings.saving') : t('admin.settings.save') }}
        </SbButton>
        <p role="status">
          <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
        </p>
      </div>
      <p v-if="formError" class="sb-import-settings__error" role="alert">{{ formError }}</p>
    </form>
  </section>
</template>

<style scoped>
.sb-import-settings {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

h2 {
  margin: 0;
  font-size: 1.35rem;
}

p {
  margin: 0;
}

.sb-import-settings__intro {
  color: var(--sb-color-text-muted);
}

.sb-import-settings__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-import-settings__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-import-settings__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}
</style>
