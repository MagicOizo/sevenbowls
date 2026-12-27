<script setup lang="ts">
import { faFileArrowDown } from '@fortawesome/free-solid-svg-icons';
import type { FamilyExportLink } from '@sevenbowls/shared';
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import { errorText } from '../../lib/error-text';
import { api } from '../../lib/session';

/**
 * The export of the family's data (Notes/sevenbowls-plan.md, Slice 31), for
 * the family admins with `family.settings`: one ZIP with everything the
 * instance stores about the family. The API hands out a link good for a
 * minute, and the browser downloads it itself — straight to disk, however
 * many pictures there are.
 */
const { t } = useI18n();

const busy = ref(false);
const message = ref<string | null>(null);
const failed = ref(false);

async function start(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  message.value = null;
  failed.value = false;
  try {
    const { url } = await api<FamilyExportLink>('/family/export', { method: 'POST' });
    if (typeof url !== 'string' || !url.startsWith('/')) throw new Error('unexpected answer');
    // A link of our own with `download`: the browser saves it, the page stays.
    const link = document.createElement('a');
    link.href = url;
    link.download = '';
    link.click();
    message.value = t('familyExport.started');
  } catch (error) {
    failed.value = true;
    message.value = errorText(t, error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="sb-export" aria-labelledby="export-title">
    <h2 id="export-title">{{ t('familyExport.title') }}</h2>
    <p class="sb-export__muted">{{ t('familyExport.intro') }}</p>
    <div>
      <SbButton variant="secondary" :icon="faFileArrowDown" :disabled="busy" @click="start">
        {{ t('familyExport.download') }}
      </SbButton>
    </div>
    <p
      class="sb-export__status"
      :class="{ 'sb-export__error': failed && message }"
      :role="failed ? 'alert' : 'status'"
    >
      {{ message }}
    </p>
  </section>
</template>

<style scoped>
/* Like the sections FamilyView draws itself, whose scoped styles stop at this component. */
h2 {
  margin: 0;
  font-size: 1.25rem;
}

p {
  margin: 0;
}

.sb-export {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-export__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-export__status {
  font-size: 0.9rem;
}

.sb-export__status:empty {
  display: none;
}

.sb-export__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
