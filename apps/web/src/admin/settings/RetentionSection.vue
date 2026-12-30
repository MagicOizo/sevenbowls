<script setup lang="ts">
import {
  type FamilyRetentionPreview,
  RETENTION_DAYS,
  type SettingsSnapshot,
  retentionDaysOfSetting,
} from '@sevenbowls/shared';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips, { type ChoiceChip } from '../../design-system/components/SbChoiceChips.vue';
import { adminApi } from '../api';
import { errorText } from './error-text';
import TrashMaxForm from './TrashMaxForm.vue';

/**
 * The retention of deleted families on the settings page
 * (Notes/sevenbowls-plan.md, Slice 30): off, or after how many days a family
 * a server admin deleted goes for good by itself, with everything in it. A
 * dry run first counts the families that would go today. The families' own
 * trash has a retention of its own, set by each family admin, with a bound
 * set here below (TrashMaxForm, Slice 37).
 */
const props = defineProps<{ snapshot: SettingsSnapshot }>();
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t } = useI18n();

const KEY = 'retention.deletedFamilies';

const storedValue = (snapshot: SettingsSnapshot): string =>
  String(retentionDaysOfSetting(snapshot.values[KEY]) ?? 'off');

const chosen = ref(storedValue(props.snapshot));
const saving = ref(false);
const savedNotice = ref(false);
const formError = ref<string | null>(null);
const previewing = ref(false);
const previewText = ref<string | null>(null);

watch(
  () => props.snapshot,
  (snapshot) => {
    chosen.value = storedValue(snapshot);
  },
);

const options = computed<ChoiceChip[]>(() => [
  { value: 'off', label: t('admin.settings.retention.off') },
  ...RETENTION_DAYS.map((days) => ({
    value: String(days),
    label: t('admin.settings.retention.days', { n: days }, days),
  })),
]);

const chosenDays = computed(() => retentionDaysOfSetting(chosen.value));
const changed = computed(() => chosen.value !== storedValue(props.snapshot));

function choose(value: string[] | string): void {
  chosen.value = Array.isArray(value) ? (value[0] ?? 'off') : value;
  previewText.value = null;
  savedNotice.value = false;
}

async function runPreview(): Promise<void> {
  const days = chosenDays.value;
  if (days === null || previewing.value) return;
  previewing.value = true;
  formError.value = null;
  try {
    const answer = await adminApi<FamilyRetentionPreview>(
      `/settings/retention/preview?days=${String(days)}`,
    );
    if (typeof answer.families !== 'number') throw new Error('unexpected answer');
    previewText.value = t(
      'admin.settings.retention.previewAnswer',
      {
        days,
        families: t(
          'admin.settings.retention.familyCount',
          { n: answer.families },
          answer.families,
        ),
      },
      days,
    );
  } catch (error) {
    formError.value = errorText(t, error);
  } finally {
    previewing.value = false;
  }
}

async function save(): Promise<void> {
  if (!changed.value || saving.value) return;
  saving.value = true;
  savedNotice.value = false;
  formError.value = null;
  try {
    const snapshot = await adminApi<SettingsSnapshot>('/settings', {
      method: 'PATCH',
      body: { values: { [KEY]: chosen.value } },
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
  <section class="sb-retention" aria-labelledby="retention-title">
    <h2 id="retention-title">{{ t('admin.settings.retention.title') }}</h2>
    <p class="sb-retention__intro">{{ t('admin.settings.retention.intro') }}</p>

    <form class="sb-retention__form" novalidate @submit.prevent="save">
      <SbChoiceChips
        :model-value="chosen"
        :legend="t('admin.settings.retention.legend')"
        :hint="t('admin.settings.retention.hint')"
        :options="options"
        @update:model-value="choose"
      />
      <div class="sb-retention__actions">
        <SbButton
          variant="secondary"
          :disabled="chosenDays === null || previewing"
          @click="runPreview"
        >
          {{ t('admin.settings.retention.preview') }}
        </SbButton>
        <SbButton type="submit" :disabled="!changed || saving">
          {{ saving ? t('admin.settings.saving') : t('admin.settings.save') }}
        </SbButton>
        <p class="sb-retention__feedback" role="status">
          <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
        </p>
      </div>
      <p class="sb-retention__preview" role="status">{{ previewText }}</p>
      <p v-if="formError" class="sb-retention__error" role="alert">{{ formError }}</p>
    </form>
    <TrashMaxForm :snapshot="snapshot" @saved="emit('saved', $event)" />
  </section>
</template>

<style scoped>
.sb-retention {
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

.sb-retention__intro {
  color: var(--sb-color-text-muted);
}

.sb-retention__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-retention__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-retention__preview:empty {
  display: none;
}

.sb-retention__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}
</style>
