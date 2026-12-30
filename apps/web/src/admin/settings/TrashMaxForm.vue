<script setup lang="ts">
import {
  RETENTION_DAYS,
  type SettingsSnapshot,
  TRASH_MAX_GRACE_DAYS,
  type TrashMaxPreview,
  retentionDaysOfSetting,
} from '@sevenbowls/shared';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips, { type ChoiceChip } from '../../design-system/components/SbChoiceChips.vue';
import { adminApi } from '../api';
import { errorText } from './error-text';

/**
 * The bound for every family's trash (Notes/sevenbowls-plan.md, Slice 37):
 * off, or the longest retention a family may choose. Families choose less,
 * never more and never off; their own choice stays stored. Set or
 * shortened, it bites after a grace period, and the family admins it
 * shortens hear by mail. A dry run first counts what that would mean.
 */
const props = defineProps<{ snapshot: SettingsSnapshot }>();
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t } = useI18n();

const KEY = 'retention.familyTrashMax';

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
  { value: 'off', label: t('admin.settings.trashMax.off') },
  ...RETENTION_DAYS.map((days) => ({
    value: String(days),
    label: t('admin.settings.trashMax.days', { n: days }, days),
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
    const answer = await adminApi<TrashMaxPreview>(
      `/settings/retention/trash-max/preview?days=${String(days)}`,
    );
    if (typeof answer.families !== 'number' || typeof answer.dishes !== 'number') {
      throw new Error('unexpected answer');
    }
    previewText.value = t(
      'admin.settings.trashMax.previewAnswer',
      {
        days,
        grace: TRASH_MAX_GRACE_DAYS,
        families: t(
          'admin.settings.retention.familyCount',
          { n: answer.families },
          answer.families,
        ),
        entries: t(
          'admin.settings.trashMax.entryCount',
          { n: answer.dishes + answer.ingredients },
          answer.dishes + answer.ingredients,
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
  <form class="sb-trash-max" novalidate @submit.prevent="save">
    <SbChoiceChips
      :model-value="chosen"
      :legend="t('admin.settings.trashMax.legend')"
      :hint="t('admin.settings.trashMax.hint', { grace: TRASH_MAX_GRACE_DAYS })"
      :options="options"
      @update:model-value="choose"
    />
    <div class="sb-trash-max__actions">
      <SbButton
        variant="secondary"
        :disabled="chosenDays === null || previewing"
        @click="runPreview"
      >
        {{ t('admin.settings.trashMax.preview') }}
      </SbButton>
      <SbButton type="submit" :disabled="!changed || saving">
        {{ saving ? t('admin.settings.saving') : t('admin.settings.save') }}
      </SbButton>
      <p class="sb-trash-max__feedback" role="status">
        <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
      </p>
    </div>
    <p class="sb-trash-max__preview" role="status">{{ previewText }}</p>
    <p v-if="formError" class="sb-trash-max__error" role="alert">{{ formError }}</p>
  </form>
</template>

<style scoped>
.sb-trash-max {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

p {
  margin: 0;
}

.sb-trash-max__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-trash-max__preview:empty {
  display: none;
}

.sb-trash-max__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}
</style>
