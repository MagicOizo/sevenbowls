<script setup lang="ts">
import type { SettingKey, SettingsSnapshot } from '@sevenbowls/shared';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { adminApi } from '../api';
import { errorText } from './error-text';

/**
 * Whether the server may open addresses in private networks for something
 * a family chose, on the settings page. Off by default; the warning says
 * what switching it on means. `import`: the recipe import
 * (Notes/sevenbowls-plan.md §2.6, Slice 14); `familyOidc`: the families' own
 * sign-in providers (Slice 27). `level` 3 puts it inside a group of the
 * settings page, under a shorter title (Slice 29).
 */
const props = withDefaults(
  defineProps<{ snapshot: SettingsSnapshot; area?: 'import' | 'familyOidc'; level?: 2 | 3 }>(),
  { area: 'import', level: 2 },
);
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t } = useI18n();

const SETTING = {
  import: 'import.privateNetworks',
  familyOidc: 'oidc.familyPrivateNetworks',
} as const satisfies Record<string, SettingKey>;
const setting = computed(() => SETTING[props.area]);
const text = (name: string): string => t(`admin.settings.${props.area}.${name}`);
const titleId = computed(() => `${props.area}-networks-title`);
const title = computed(() => text(props.level === 2 ? 'title' : 'short'));

const stored = (): boolean => props.snapshot.values[setting.value] === true;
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
      body: { values: { [setting.value]: allowed.value } },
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
  <section class="sb-import-settings" :aria-labelledby="titleId">
    <component :is="`h${level}`" :id="titleId" class="sb-import-settings__title">
      {{ title }}
    </component>
    <p class="sb-import-settings__intro">{{ text('intro') }}</p>
    <form class="sb-import-settings__form" novalidate @submit.prevent="save">
      <SbToggle v-model="allowed" :label="text('privateNetworks')" />
      <p class="sb-import-settings__intro">{{ text('warning') }}</p>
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

.sb-import-settings__title {
  margin: 0;
  font-size: 1.35rem;
}

h3.sb-import-settings__title {
  font-size: 1.15rem;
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
