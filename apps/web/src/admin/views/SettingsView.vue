<script setup lang="ts">
import type { SettingsSnapshot } from '@sevenbowls/shared';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import { adminApi } from '../api';
import { adminPageName } from '../router';
import ImportSection from '../settings/ImportSection.vue';
import LegalSection from '../settings/LegalSection.vue';
import MailSection from '../settings/MailSection.vue';
import OidcSection from '../settings/OidcSection.vue';
import RegistrationSection from '../settings/RegistrationSection.vue';
import { errorText } from '../settings/error-text';

/** The system settings (Notes/sevenbowls-plan.md §2.5, Slice 5). */
const { t } = useI18n();
const snapshot = ref<SettingsSnapshot | null>(null);
const loadError = ref<string | null>(null);

async function load(): Promise<void> {
  loadError.value = null;
  try {
    snapshot.value = await adminApi<SettingsSnapshot>('/settings');
  } catch (error) {
    loadError.value = `${t('admin.settings.loadFailed')} ${errorText(t, error)}`;
  }
}

onMounted(load);
</script>

<template>
  <section class="sb-settings">
    <h1 tabindex="-1">{{ adminPageName('settings') }}</h1>
    <p class="sb-settings__intro">{{ t('admin.settings.intro') }}</p>
    <div v-if="loadError" class="sb-settings__error" role="alert">
      <p>{{ loadError }}</p>
      <SbButton variant="secondary" @click="load">{{ t('admin.settings.retry') }}</SbButton>
    </div>
    <p v-else-if="snapshot === null" role="status">{{ t('admin.session.loading') }}</p>
    <template v-else>
      <MailSection :snapshot="snapshot" @saved="snapshot = $event" />
      <OidcSection config="admin" :snapshot="snapshot" @saved="snapshot = $event" />
      <OidcSection config="family" :snapshot="snapshot" @saved="snapshot = $event" />
      <ImportSection area="familyOidc" :snapshot="snapshot" @saved="snapshot = $event" />
      <LegalSection :snapshot="snapshot" @saved="snapshot = $event" />
      <RegistrationSection :snapshot="snapshot" @saved="snapshot = $event" />
      <ImportSection :snapshot="snapshot" @saved="snapshot = $event" />
    </template>
  </section>
</template>

<style scoped>
.sb-settings {
  display: flex;
  flex-direction: column;
  gap: 2.5rem;
  max-width: 40rem;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-settings__intro {
  color: var(--sb-color-text-muted);
}

.sb-settings__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
